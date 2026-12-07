import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import type { Department, DepartmentCode, DepartmentPermission, Permission } from '@/types/crm';
import {
  ALL_PERMISSION_CODES,
  DEFAULT_DEPARTMENT_PERMISSIONS,
  DEPARTMENTS,
  type PermissionCode,
} from './permissions';

const PERMISSION_OVERRIDES_STORAGE_KEY = 'digo_crm_department_permission_overrides_v1';

type DepartmentPermissionOverrides = Record<string, PermissionCode[]>;

function readLocalPermissionOverrides(): DepartmentPermissionOverrides {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(PERMISSION_OVERRIDES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return parsed as DepartmentPermissionOverrides;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function writeLocalPermissionOverrides(overrides: DepartmentPermissionOverrides): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PERMISSION_OVERRIDES_STORAGE_KEY, JSON.stringify(overrides));
    }
  } catch {
    // ignore storage errors
  }
}

/** Effective permission set for a department, accounting for admin overrides. */
export function getEffectiveDepartmentPermissions(
  departmentCode: string,
): PermissionCode[] {
  const overrides = readLocalPermissionOverrides();
  if (Object.prototype.hasOwnProperty.call(overrides, departmentCode)) {
    return [...(overrides[departmentCode] || [])];
  }
  return [
    ...(DEFAULT_DEPARTMENT_PERMISSIONS[departmentCode as keyof typeof DEFAULT_DEPARTMENT_PERMISSIONS] || []),
  ];
}

export interface RbacContextPayload {
  active: boolean;
  departmentCode: DepartmentCode | null;
  departmentName: string | null;
  homePath: string;
  permissions: PermissionCode[];
}

export const rbacService = {
  async getMyContext(): Promise<RbacContextPayload | null> {
    if (!isSupabaseConfigured || !supabase) {
      return null;
    }

    const { data, error } = await supabase.rpc('get_my_rbac_context');
    if (error) throw error;
    if (!data || !data.active) {
      return {
        active: false,
        departmentCode: null,
        departmentName: null,
        homePath: '/login',
        permissions: [],
      };
    }

    const prof = data.profile as {
      department_code: DepartmentCode;
      department_name: string;
      home_path: string;
    };

    return {
      active: true,
      departmentCode: prof.department_code,
      departmentName: prof.department_name,
      homePath: prof.home_path || '/dashboard',
      permissions: Array.isArray(data.permissions) ? (data.permissions as PermissionCode[]) : [],
    };
  },

  async listDepartments(): Promise<Department[]> {
    if (!isSupabaseConfigured || !supabase) {
      const now = new Date().toISOString();
      return DEPARTMENTS.map((d, idx) => ({
        id: d.code,
        code: d.code,
        name: d.name,
        home_path: d.homePath,
        sort_order: (idx + 1) * 10,
        created_at: now,
        updated_at: now,
      }));
    }

    const { data, error } = await supabase
      .from('departments')
      .select('*')
      .order('sort_order', { ascending: true });
    if (error) throw error;
    return (data || []) as Department[];
  },

  async listPermissions(): Promise<Permission[]> {
    if (!isSupabaseConfigured || !supabase) {
      const now = new Date().toISOString();
      return ALL_PERMISSION_CODES.map((code) => ({
        code,
        module: code.split('.')[0],
        description: code,
        created_at: now,
      }));
    }

    const { data, error } = await supabase
      .from('permissions')
      .select('*')
      .order('module', { ascending: true })
      .order('code', { ascending: true });
    if (error) throw error;
    return (data || []) as Permission[];
  },

  async listDepartmentPermissions(departmentId?: string): Promise<DepartmentPermission[]> {
    if (!isSupabaseConfigured || !supabase) {
      const now = new Date().toISOString();
      const rows: DepartmentPermission[] = [];
      const overrides = readLocalPermissionOverrides();
      for (const [dept, defaultPerms] of Object.entries(DEFAULT_DEPARTMENT_PERMISSIONS)) {
        if (departmentId && dept !== departmentId) continue;
        const perms = Object.prototype.hasOwnProperty.call(overrides, dept)
          ? overrides[dept]
          : defaultPerms;
        for (const code of perms) {
          rows.push({
            id: `${dept}:${code}`,
            department_id: dept,
            permission_code: code,
            created_at: now,
          });
        }
      }
      return rows;
    }

    let query = supabase.from('department_permissions').select('*');
    if (departmentId) {
      query = query.eq('department_id', departmentId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return (data || []) as DepartmentPermission[];
  },

  async setDepartmentPermission(
    departmentId: string,
    permissionCode: PermissionCode,
    enabled: boolean,
  ): Promise<void> {
    if (!isSupabaseConfigured || !supabase) {
      const overrides = readLocalPermissionOverrides();
      const current = Object.prototype.hasOwnProperty.call(overrides, departmentId)
        ? [...overrides[departmentId]]
        : [
            ...(DEFAULT_DEPARTMENT_PERMISSIONS[
              departmentId as keyof typeof DEFAULT_DEPARTMENT_PERMISSIONS
            ] || []),
          ];
      const next = new Set(current);
      if (enabled) next.add(permissionCode);
      else next.delete(permissionCode);
      overrides[departmentId] = Array.from(next);
      writeLocalPermissionOverrides(overrides);
      return;
    }

    if (enabled) {
      const { error } = await supabase.from('department_permissions').upsert(
        { department_id: departmentId, permission_code: permissionCode },
        { onConflict: 'department_id,permission_code' },
      );
      if (error) throw error;
    } else {
      const { error } = await supabase
        .from('department_permissions')
        .delete()
        .eq('department_id', departmentId)
        .eq('permission_code', permissionCode);
      if (error) throw error;
    }
  },
};
