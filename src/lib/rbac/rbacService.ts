import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import type { Department, DepartmentCode, DepartmentPermission, Permission } from '@/types/crm';
import {
  ALL_PERMISSION_CODES,
  DEFAULT_DEPARTMENT_PERMISSIONS,
  DEPARTMENTS,
  type PermissionCode,
} from './permissions';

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
      for (const [dept, perms] of Object.entries(DEFAULT_DEPARTMENT_PERMISSIONS)) {
        if (departmentId && dept !== departmentId) continue;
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
      throw new Error('Permission editing requires a live Supabase connection.');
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
