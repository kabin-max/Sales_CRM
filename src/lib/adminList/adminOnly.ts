import { crmStore } from '@/lib/crmStore';
import { resolveOrgRole } from '@/lib/rbac';
import { isSupabaseConfigured } from '@/lib/supabase';

/**
 * Enforce the admin role at the service boundary, not only in the router.
 * Local mode resolves the active profile from the local DB; Supabase mode
 * relies on the authenticated profile already loaded by AuthContext plus RLS.
 */
export async function adminOnly<T>(fn: () => Promise<T> | T): Promise<T> {
  if (isSupabaseConfigured) {
    const actorId = crmStore.getCurrentActorId();
    if (!actorId) {
      throw new Error('FORBIDDEN: Administrator permission is required for this action.');
    }
    const profiles = await crmStore.getProfiles();
    const actor = profiles.find((profile) => profile.id === actorId);
    if (!actor || actor.status !== 'active' || resolveOrgRole(actor) !== 'admin') {
      throw new Error('FORBIDDEN: Administrator permission is required for this action.');
    }
    return fn();
  }

  const db = crmStore.loadLocalDb();
  const actor = db.profiles.find((p) => p.id === crmStore.getCurrentActorId());
  if (!actor || actor.status !== 'active' || resolveOrgRole(actor) !== 'admin') {
    throw new Error('FORBIDDEN: Administrator permission is required for this action.');
  }
  return fn();
}