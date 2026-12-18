import React from 'react';
import { Link } from 'react-router-dom';
import { DEPARTMENTS } from '../../lib/rbac';
import type { DepartmentCode } from '../../types/crm';

type ReportDepartment = Exclude<DepartmentCode, 'admin'>;

/** Departments that have a Team Lead dashboard (everything except Admin). */
export const TEAM_LEAD_VIEW_DEPARTMENTS = DEPARTMENTS.filter(
  (d): d is (typeof DEPARTMENTS)[number] & { code: ReportDepartment } => d.code !== 'admin'
);

/** Admin's read-only view of a department's Team Lead dashboard. */
export function teamLeadViewPath(dept: ReportDepartment): string {
  return `/admin/team-lead-view/${dept}`;
}

export const TeamLeadDepartmentTabs: React.FC<{ active?: ReportDepartment; counts?: Record<string, number> }> = ({
  active,
  counts,
}) => (
  <nav aria-label="Departments" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
    {TEAM_LEAD_VIEW_DEPARTMENTS.map((d) => {
      const isActive = d.code === active;
      return (
        <Link
          key={d.code}
          to={teamLeadViewPath(d.code)}
          aria-current={isActive ? 'page' : undefined}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
            isActive
              ? 'border-blue-600 bg-blue-600 text-white'
              : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-700'
          }`}
        >
          {d.name}
          {counts && counts[d.code] !== undefined && (
            <span className={`tabular-nums ${isActive ? 'text-blue-100' : 'text-slate-400'}`}>
              {counts[d.code]}
            </span>
          )}
        </Link>
      );
    })}
  </nav>
);

