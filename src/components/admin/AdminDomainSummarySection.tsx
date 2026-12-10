import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Users } from '@phosphor-icons/react';
import type { OrgRole } from '../../types/crm';

export interface AdminDomainEmployeeRow {
  id: string;
  name: string;
  email: string;
  roleLabel: string;
  orgRole: OrgRole;
  isActive: boolean;
  progressSummary: string;
}

export interface AdminDomainActivityItem {
  id: string;
  title: string;
  meta: string;
  status: string;
  statusTone?: 'emerald' | 'amber' | 'rose' | 'blue' | 'neutral';
  date: string;
  to?: string;
}

export interface AdminDomainHighlightStat {
  label: string;
  value: string | number;
  subtext?: string;
  to?: string;
}

export interface AdminDomainQuickLink {
  label: string;
  to: string;
}

export interface AdminDomainSummarySectionProps {
  id?: string;
  title: string;
  subtitle: string;
  dashboardPath: string;
  dashboardLabel: string;
  employeeDrilldownPath: string;
  /** When false, hides employee-directory drill-down links (role-scoped views). */
  employeeDirectoryVisible?: boolean;
  /** When true, hides Active-Inactive/Progress cards (personal view). */
  hideWorkforceCards?: boolean;
  /** When true, omits the Employees table column so Recent Activity spans full width. */
  hideEmployeesTable?: boolean;
  teamLeadName?: string | null;
  headcount: number;
  activeCount: number;
  inactiveCount: number;
  progressPct: number;
  progressLabel: string;
  progressDetail: string;
  highlights: readonly AdminDomainHighlightStat[];
  quickLinks?: readonly AdminDomainQuickLink[];
  employees: readonly AdminDomainEmployeeRow[];
  recentActivity: readonly AdminDomainActivityItem[];
  emptyActivityText?: string;
}

function appendQueryParam(basePath: string, key: string, value: string): string {
  return basePath.includes('?') ? `${basePath}&${key}=${value}` : `${basePath}?${key}=${value}`;
}

function badgeClassForTone(tone: AdminDomainActivityItem['statusTone']): string {
  switch (tone) {
    case 'emerald':
      return 'crm-badge-emerald';
    case 'amber':
      return 'crm-badge-amber';
    case 'rose':
      return 'crm-badge-rose';
    case 'blue':
      return 'crm-badge-blue';
    default:
      return 'crm-badge-neutral';
  }
}

export const AdminDomainSummarySection: React.FC<AdminDomainSummarySectionProps> = ({
  id,
  title,
  subtitle,
  dashboardPath,
  dashboardLabel,
  employeeDrilldownPath,
  employeeDirectoryVisible = true,
  hideWorkforceCards = false,
  hideEmployeesTable = false,
  teamLeadName,
  headcount,
  activeCount,
  inactiveCount,
  progressPct,
  progressLabel,
  progressDetail,
  highlights,
  quickLinks = [],
  employees,
  recentActivity,
  emptyActivityText = 'No recent activity recorded.',
}) => {
  const [showAllEmployees, setShowAllEmployees] = useState(false);

  const clampedProgress = Math.min(100, Math.max(0, Math.round(progressPct)));
  const visibleEmployees = showAllEmployees ? employees : employees.slice(0, 5);
  const activeFilterPath = appendQueryParam(employeeDrilldownPath, 'status', 'active');
  const inactiveFilterPath = appendQueryParam(employeeDrilldownPath, 'status', 'deactivated');

  return (
    <section id={id} className="crm-card overflow-hidden">
      {/* Header */}
      <div className="crm-section-header">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="crm-section-title">{title}</h3>
            {teamLeadName !== undefined && (
              <span className="text-[11px] text-slate-500">
                Lead:{' '}
                <span className="font-semibold text-slate-700">
                  {teamLeadName || 'Unassigned'}
                </span>
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
            {quickLinks.map((ql) => (
              <Link
                key={ql.to}
                to={ql.to}
                className="text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                {ql.label}
              </Link>
            ))}
            {employeeDirectoryVisible && (
              <Link to={employeeDrilldownPath} className="crm-btn-secondary h-8">
                <Users aria-hidden="true" weight="bold" size={13} />
                <span>Full Employee List ({headcount})</span>
              </Link>
            )}
            <Link to={dashboardPath} className="crm-btn-primary h-8">
              <span>{dashboardLabel}</span>
              <ArrowRight aria-hidden="true" weight="bold" size={12} />
            </Link>
          </div>
        </div>

      {/* Standardized Key Stats Strip: Active/Inactive · Progress · Domain KPIs */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          hideWorkforceCards ? 'sm:grid-cols-3 lg:grid-cols-3' : 'lg:grid-cols-5'
        } gap-3 p-4 border-b border-slate-100 bg-slate-50/50`}
      >
        {!hideWorkforceCards && (
          <div className="crm-kpi-card">
            <span className="crm-kpi-label">Active / Inactive</span>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {employeeDirectoryVisible ? (
                <>
                  <Link to={activeFilterPath} className="crm-badge crm-badge-emerald hover:opacity-85">
                    {activeCount} active
                  </Link>
                  <Link to={inactiveFilterPath} className="crm-badge crm-badge-rose hover:opacity-85">
                    {inactiveCount} inactive
                  </Link>
                </>
              ) : (
                <>
                  <span className="crm-badge crm-badge-emerald">{activeCount} active</span>
                  <span className="crm-badge crm-badge-rose">{inactiveCount} inactive</span>
                </>
              )}
            </div>
            <div className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
              {headcount > 0
                ? `${Math.round((activeCount / headcount) * 100)}% workforce active`
                : 'No members assigned'}
            </div>
          </div>
        )}

        {!hideWorkforceCards && (
          <div className="crm-kpi-card">
            <div className="flex items-center justify-between gap-2">
              <span className="crm-kpi-label">{progressLabel}</span>
              <span className="text-xs font-mono font-bold text-blue-600 tabular-nums">
                {clampedProgress}%
              </span>
            </div>
            <div className="mt-2 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all"
                style={{ width: `${clampedProgress}%` }}
              />
            </div>
            <div className="mt-1.5 text-[11px] text-slate-500 truncate">{progressDetail}</div>
          </div>
        )}

        {highlights.slice(0, 3).map((stat) =>
          stat.to ? (
            <Link key={stat.label} to={stat.to} className="crm-kpi-card group">
              <span className="crm-kpi-label">{stat.label}</span>
              <div className="mt-1 crm-kpi-value">{stat.value}</div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                <span className="truncate">{stat.subtext || 'Open'}</span>
                <ArrowUpRight aria-hidden="true" weight="bold" size={11} className="text-blue-600" />
              </div>
            </Link>
          ) : (
            <div key={stat.label} className="crm-kpi-card">
              <span className="crm-kpi-label">{stat.label}</span>
              <div className="mt-1 crm-kpi-value">{stat.value}</div>
              {stat.subtext && (
                <div className="mt-1 text-[11px] text-slate-500 truncate">{stat.subtext}</div>
              )}
            </div>
          )
        )}
      </div>

      {/* Detail Columns: Employees Roster (optional) + Recent Activity */}
      <div
        className={`grid grid-cols-1 ${
          hideEmployeesTable ? '' : 'xl:grid-cols-2 xl:divide-x'
        } divide-y xl:divide-y-0 divide-slate-100`}
      >
        {!hideEmployeesTable && (
          <div className="flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100 bg-slate-50/40">
              <span className="text-xs font-semibold text-slate-800">
                Employees ({employees.length})
              </span>
              {employees.length > 5 && (
                <button
                  type="button"
                  onClick={() => setShowAllEmployees((prev) => !prev)}
                  className="text-[11px] font-semibold text-blue-600 hover:underline"
                >
                  {showAllEmployees ? 'Show fewer' : `Show all ${employees.length}`}
                </button>
              )}
            </div>

            {visibleEmployees.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No employees assigned to this group yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Role</th>
                      <th>Status</th>
                      <th>Progress / Output</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleEmployees.map((emp) => (
                      <tr key={emp.id} className={!emp.isActive ? 'opacity-65 bg-slate-50/40' : ''}>
                        <td>
                          <div className="font-semibold text-slate-900">{emp.name}</div>
                          <div className="text-[11px] text-slate-500">{emp.email}</div>
                        </td>
                        <td>
                          <span
                            className={`crm-badge ${
                              emp.orgRole === 'admin'
                                ? 'crm-badge-blue'
                                : emp.orgRole === 'team_lead'
                                  ? 'crm-badge-amber'
                                  : 'crm-badge-neutral'
                            }`}
                          >
                            {emp.roleLabel}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`crm-badge ${
                              emp.isActive ? 'crm-badge-emerald' : 'crm-badge-rose'
                            }`}
                          >
                            {emp.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="text-xs text-slate-700">{emp.progressSummary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {employeeDirectoryVisible && (
            <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/30 flex items-center justify-end">
              <Link
                to={employeeDrilldownPath}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
              >
                <span>Drill down to full employee list</span>
                <ArrowRight aria-hidden="true" weight="bold" size={12} />
              </Link>
            </div>
          )}
          </div>
        )}

        {/* Right: Recent Activity */}
        <div className="flex flex-col">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100 bg-slate-50/40">
            <span className="text-xs font-semibold text-slate-800">Recent Activity</span>
            <Link to={dashboardPath} className="text-[11px] font-semibold text-blue-600 hover:underline">
              Open queue &rarr;
            </Link>
          </div>

          {recentActivity.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">{emptyActivityText}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Activity</th>
                    <th>Status</th>
                    <th className="text-right">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {recentActivity.slice(0, 5).map((item) => (
                    <tr key={item.id}>
                      <td className="max-w-xs">
                        {item.to ? (
                          <Link
                            to={item.to}
                            className="block font-semibold text-slate-900 truncate hover:text-blue-600"
                          >
                            {item.title}
                          </Link>
                        ) : (
                          <div className="font-semibold text-slate-900 truncate">{item.title}</div>
                        )}
                        <div className="text-[11px] text-slate-500 truncate">{item.meta}</div>
                      </td>
                      <td>
                        <span
                          className={`crm-badge capitalize ${badgeClassForTone(item.statusTone)}`}
                        >
                          {item.status}
                        </span>
                      </td>
                      <td className="text-right font-mono text-[11px] tabular-nums text-slate-500 whitespace-nowrap">
                        {item.date || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
export interface AdminGroupedSummarySectionProps {
  title: string;
  description?: string;
  /** Sections to render. Use `visibleSectionIds` to scope by role/permissions. */
  sections: readonly AdminDomainSummarySectionProps[];
  /** When provided, only sections whose id/title key appears here are rendered. */
  visibleSectionKeys?: readonly string[];
  /** Stable keys matching `sections` (defaults to each section's `id` or `title`). */
  sectionKeys?: readonly string[];
  toolbar?: React.ReactNode;
  /** When true, omits the outer title/description/toolbar header (avoids duplicates). */
  hideHeader?: boolean;
  emptyMessage?: string;
}

function sectionKeyAt(
  section: AdminDomainSummarySectionProps,
  index: number,
  keys?: readonly string[],
): string {
  return keys?.[index] ?? section.id ?? section.title;
}

/**
 * Reusable grouped summary section: renders a heading/toolbar and a stack of
 * `AdminDomainSummarySection` cards. Role visibility is applied by passing the
 * allowed `visibleSectionKeys` (Admin = all six, Team Lead = own dept + workspace,
 * Employee = workspace only).
 */
export const AdminGroupedSummarySection: React.FC<AdminGroupedSummarySectionProps> = ({
  title,
  description,
  sections,
  visibleSectionKeys,
  sectionKeys,
  toolbar,
  hideHeader = false,
  emptyMessage = 'No summary sections are available for your role.',
}) => {
  const visibleSections = sections
    .map((section, index) => ({ section, key: sectionKeyAt(section, index, sectionKeys) }))
    .filter(({ key }) => !visibleSectionKeys || visibleSectionKeys.includes(key));

  return (
    <div className="space-y-4">
      {!hideHeader && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900">{title}</h2>
            {description && <p className="text-[11px] text-slate-500">{description}</p>}
          </div>
          {toolbar}
        </div>
      )}

      {visibleSections.length === 0 ? (
        <div className="crm-card p-6 text-center text-xs text-slate-500">{emptyMessage}</div>
      ) : (
        visibleSections.map(({ section, key }) => (
          <AdminDomainSummarySection key={key} {...section} />
        ))
      )}
    </div>
  );
};

export default AdminDomainSummarySection;
