import type { Profile } from '../types/crm';
import { resolveDepartmentCode } from './rbac';

/**
 * People a support record can be assigned to: Support and Admin, the only ones
 * who can open it. `current` (id or email) keeps an existing assignee listed.
 */
export function supportAssignees(profiles: Profile[], current?: string | null): Profile[] {
  return profiles.filter((p) => {
    if (current && (p.id === current || p.email === current)) return true;
    const department = resolveDepartmentCode(p);
    return p.status === 'active' && (department === 'support' || department === 'admin');
  });
}
