import type { DepartmentCode, Profile } from '../types/crm';
import { resolveDepartmentCode } from './rbac';

/**
 * People a support record can be assigned to: the departments that work it
 * (Support unless given) and Admin, the only ones who can open it. `current` (id or email) keeps an existing assignee listed.
 */
export function supportAssignees(
  profiles: Profile[],
  current?: string | null,
  departments: readonly DepartmentCode[] = ['support'],
): Profile[] {
  return profiles.filter((p) => {
    if (current && (p.id === current || p.email === current)) return true;
    const department = resolveDepartmentCode(p);
    return p.status === 'active' && (department === 'admin' || departments.includes(department));
  });
}
