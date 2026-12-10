import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_PERMISSION_CODES, DEFAULT_DEPARTMENT_PERMISSIONS, DEPARTMENTS } from '@/lib/rbac';
import type { DepartmentCode } from '@/types/crm';

/**
 * Backend permission matrix: every permission code in TypeScript must exist in
 * the SQL migrations, and every department grant in SQL must match the local
 * defaults. This is the drift guard for the role/permission matrix.
 */
describe('Backend permission matrix parity', () => {
  const migrationsDir = resolve(process.cwd(), 'supabase/migrations');
  const migrations = readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => readFileSync(resolve(migrationsDir, name), 'utf8'));

  function permissionInserts(sql: string): Array<{ code: string; module: string }> {
    const insert = sql.match(
      /INSERT INTO public\.permissions \(code, module, description\) VALUES([\s\S]*?)ON CONFLICT/,
    );
    if (!insert) return [];
    return Array.from(insert[1].matchAll(/\('([a-z_]+\.[a-z_]+)',\s*'([a-z_]+)',/g)).map(
      (m) => ({ code: m[1], module: m[2] }),
    );
  }

  function departmentGrants(sql: string): Array<{ dept: string; code: string }> {
    const grants: Array<{ dept: string; code: string }> = [];
    const blocks = sql.matchAll(
      /INSERT INTO public\.department_permissions \(department_id, permission_code\)[\s\S]*?VALUES([\s\S]*?)\) AS g\([a-z_, ]+\)/g,
    );
    for (const block of blocks) {
      for (const m of block[1].matchAll(/\('([a-z_]+)',\s*'([a-z_]+\.[a-z_]+)'\)/g)) {
        grants.push({ dept: m[1], code: m[2] });
      }
    }
    return grants;
  }

  it('keeps PERMISSIONS in exact sync with every permission seed migration', () => {
    const sqlCodes = migrations.flatMap(permissionInserts);
    expect(sqlCodes.length).toBeGreaterThan(0);
    expect(new Set(sqlCodes.map((row) => row.code))).toEqual(new Set(ALL_PERMISSION_CODES));
    expect(sqlCodes.map((row) => row.code).length).toBe(ALL_PERMISSION_CODES.length);
  });

  it('keeps DEFAULT_DEPARTMENT_PERMISSIONS in exact sync with migrations', () => {
    const sqlGrantsByDept = new Map<string, Set<string>>();
    for (const sql of migrations) {
      for (const { dept, code } of departmentGrants(sql)) {
        if (!sqlGrantsByDept.has(dept)) sqlGrantsByDept.set(dept, new Set());
        sqlGrantsByDept.get(dept)!.add(code);
      }
    }

    const sqlCommon = migrations.flatMap((sql) =>
      permissionInserts(sql)
        .filter((row) => row.module === 'common')
        .map((row) => row.code),
    );

    for (const dept of DEPARTMENTS) {
      if (dept.code === 'admin') {
        expect(new Set(DEFAULT_DEPARTMENT_PERMISSIONS.admin)).toEqual(new Set(ALL_PERMISSION_CODES));
        continue;
      }
      const expected = new Set([...(sqlGrantsByDept.get(dept.code) ?? []), ...sqlCommon]);
      expect(new Set(DEFAULT_DEPARTMENT_PERMISSIONS[dept.code as DepartmentCode])).toEqual(expected);
    }
  });
});