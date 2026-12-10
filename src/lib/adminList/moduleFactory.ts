import type { AdminListResult, AdminModuleConfig, AdminRecord } from './types';
import { finish, ownerFields, profileMap } from './records';
import { adminOnly } from './adminOnly';

export interface ModuleSpec<T = unknown> {
  id: AdminModuleConfig<AdminRecord>['id'];
  title: string;
  description: string;
  route: string;
  label: string;
  columns: AdminModuleConfig<AdminRecord>['columns'];
  statusOptions?: AdminModuleConfig<AdminRecord>['statusOptions'];
  sourceOptions?: AdminModuleConfig<AdminRecord>['sourceOptions'];
  searchPlaceholder?: string;
  ownerDepartment?: string;
  loadRows: (query: Parameters<AdminModuleConfig<AdminRecord>['load']>[0]) => Promise<AdminRecord[]>;
  sortValue?: (row: AdminRecord, key: string) => string | number;
  actions?: AdminModuleConfig<AdminRecord>['actions'];
  emptyTitle?: string;
  emptyDescription?: string;
  loadOwnerOptions?: AdminModuleConfig<AdminRecord>['loadOwnerOptions'];
}

export function createModuleConfig(spec: ModuleSpec): AdminModuleConfig<AdminRecord> {
  return {
    id: spec.id,
    title: spec.title,
    description: spec.description,
    route: spec.route,
    columns: spec.columns,
    statusOptions: spec.statusOptions,
    sourceOptions: spec.sourceOptions,
    searchPlaceholder: spec.searchPlaceholder,
    actions: spec.actions,
    emptyTitle: spec.emptyTitle,
    emptyDescription: spec.emptyDescription,
    loadOwnerOptions: spec.loadOwnerOptions,
    load: async (query) => {
      const rows = await adminOnly(() => spec.loadRows(query));
      return finish(rows, query, spec.label, spec.sortValue) as AdminListResult<AdminRecord>;
    },
  };
}

export function ownerOptionsFor(department?: string) {
  return async () => {
    const { crmStore } = await import('@/lib/crmStore');
    const profiles = await crmStore.getAdminProfiles();
    const filtered = profiles.filter(
      (profile) =>
        profile.status === 'active' &&
        (!department || profile.department_code === department || profile.role === department)
    );
    return [
      { value: 'all', label: 'All employees' },
      ...filtered
        .map((profile) => ({
          value: profile.id,
          label: `${profile.full_name || profile.fullName || profile.email} · ${profile.email}`,
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ];
  };
}

export async function buildOwnerMap() {
  const { crmStore } = await import('@/lib/crmStore');
  return profileMap(await crmStore.getAdminProfiles());
}

export { ownerFields, finish, profileMap };