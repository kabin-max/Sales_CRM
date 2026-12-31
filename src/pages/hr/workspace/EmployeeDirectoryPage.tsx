import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Buildings, MagnifyingGlass, TreeStructure, Users } from '@phosphor-icons/react';
import {
  EMPLOYMENT_STATUS_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  hrApi,
  type EmployeeListItem,
  type OrgTreeNode,
} from '@/lib/hrms/api';
import { Empty, ErrorState, Loading, PageHeader, Section, useHrLoad } from '../recruitment/ui';

const STATUS_TONE: Record<string, string> = {
  active: 'crm-badge-emerald',
  probation: 'crm-badge-amber',
  on_leave: 'crm-badge-blue',
  notice_period: 'crm-badge-amber',
  resigned: 'crm-badge-neutral',
  terminated: 'crm-badge-rose',
};

const OrgNodeCard: React.FC<{ node: OrgTreeNode; depth?: number }> = ({ node, depth = 0 }) => (
  <div className={depth > 0 ? 'ml-6 border-l border-slate-200 pl-4' : ''}>
    <div className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 shadow-2xs">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <Link to={`/hr/directory/${node.profile_id}`} className="text-xs font-semibold text-slate-900 hover:text-blue-600 truncate">
            {node.full_name}
          </Link>
          {node.reporting_level && (
            <span className="crm-badge crm-badge-neutral capitalize">{node.reporting_level.replace('_', ' ')}</span>
          )}
        </div>
        <div className="mt-0.5 text-[11px] text-slate-500 truncate">
          {node.job_title || node.designation_name || 'Employee'}
          {node.org_department_name ? ` · ${node.org_department_name}` : ''}
        </div>
      </div>
      <div className="shrink-0 text-[11px] text-slate-400">
        {node.direct_reports.length > 0 ? `${node.direct_reports.length} report${node.direct_reports.length === 1 ? '' : 's'}` : ''}
      </div>
    </div>
    {node.direct_reports.map((child) => (
      <OrgNodeCard key={child.profile_id} node={child} depth={depth + 1} />
    ))}
  </div>
);

export const EmployeeDirectoryPage: React.FC = () => {
  const [tab, setTab] = useState<'directory' | 'hierarchy'>('directory');
  const [q, setQ] = useState('');
  const [deptId, setDeptId] = useState('');
  const [status, setStatus] = useState('');
  const [empType, setEmpType] = useState('');
  const [page, setPage] = useState(1);

  const dirLoad = useHrLoad(
    () => hrApi.employees({ q: q.trim() || undefined, department_id: deptId || undefined, status: status || undefined, employment_type: empType || undefined, page, page_size: 25 }),
    [q, deptId, status, empType, page],
    'directory',
  );
  const treeLoad = useHrLoad(() => (tab === 'hierarchy' ? hrApi.orgHierarchy() : Promise.resolve(null)), [tab]);

  const totalPages = useMemo(() => {
    if (!dirLoad.data) return 1;
    return Math.max(1, Math.ceil(dirLoad.data.total / dirLoad.data.page_size));
  }, [dirLoad.data]);

  return (
    <div className="crm-page">
      <PageHeader
        title="People Directory & Org Structure"
        subtitle="Centralized employee records linked directly to CRM profiles and onboarding."
        actions={
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setTab('directory')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold ${
                tab === 'directory' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Users size={14} weight="duotone" /> Directory
            </button>
            <button
              type="button"
              onClick={() => setTab('hierarchy')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold ${
                tab === 'hierarchy' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <TreeStructure size={14} weight="duotone" /> Org Chart
            </button>
          </div>
        }
      />

      {tab === 'directory' ? (
        <>
          <div className="crm-card p-3">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <div className="relative">
                <MagnifyingGlass size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search name, email, code, title…"
                  className="crm-input w-full pl-8"
                />
              </div>
              <select
                className="crm-select"
                value={deptId}
                onChange={(e) => {
                  setDeptId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All departments</option>
                {(dirLoad.data?.departments ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <select
                className="crm-select"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All statuses</option>
                {Object.entries(EMPLOYMENT_STATUS_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                className="crm-select"
                value={empType}
                onChange={(e) => {
                  setEmpType(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All employment types</option>
                {Object.entries(EMPLOYMENT_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <Section
            title={`Employees (${dirLoad.data?.total ?? 0})`}
            actions={
              <Link to="/hr/recruitment/settings" className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                <Buildings size={12} weight="duotone" /> Departments & Designations
              </Link>
            }
          >
            {dirLoad.error ? (
              <ErrorState message={dirLoad.error} onRetry={dirLoad.reload} />
            ) : dirLoad.loading && !dirLoad.data ? (
              <Loading rows={5} />
            ) : !dirLoad.data?.items.length ? (
              <Empty title="No matching employees" hint="Adjust your filters or wait for new hires to complete onboarding." />
            ) : (
              <>
                <div className="overflow-x-auto -mx-4">
                  <table className="crm-table">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>ID</th>
                        <th>Department / Designation</th>
                        <th>Reporting Manager</th>
                        <th>Type</th>
                        <th>Status</th>
                        <th className="text-right">Profile</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dirLoad.data.items.map((emp: EmployeeListItem) => (
                        <tr key={emp.profile_id}>
                          <td>
                            <Link to={`/hr/directory/${emp.profile_id}`} className="font-semibold text-slate-900 hover:text-blue-600">
                              {emp.full_name}
                            </Link>
                            <div className="text-[11px] text-slate-500">{emp.email}</div>
                          </td>
                          <td className="font-mono text-[11px] text-slate-600">{emp.employee_code ?? '—'}</td>
                          <td>
                            <div className="text-xs font-medium text-slate-800">{emp.org_department_name || emp.workspace_department_code}</div>
                            <div className="text-[11px] text-slate-500">{emp.designation_name || emp.job_title || '—'}</div>
                          </td>
                          <td className="text-xs text-slate-600">{emp.manager_name ?? '—'}</td>
                          <td className="text-xs text-slate-600 capitalize">{emp.employment_type.replace('_', ' ')}</td>
                          <td>
                            <span className={`crm-badge ${STATUS_TONE[emp.employment_status] ?? 'crm-badge-neutral'}`}>
                              {EMPLOYMENT_STATUS_LABELS[emp.employment_status as keyof typeof EMPLOYMENT_STATUS_LABELS] ?? emp.employment_status}
                            </span>
                          </td>
                          <td className="text-right">
                            <Link to={`/hr/directory/${emp.profile_id}`} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                              Open Profile
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {totalPages > 1 && (
                  <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
                    <span>
                      Page {dirLoad.data.page} of {totalPages}
                    </span>
                    <div className="flex gap-1.5">
                      <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                        Previous
                      </button>
                      <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </Section>
        </>
      ) : (
        <Section title={`Reporting Hierarchy (${treeLoad.data?.total_active ?? 0} active)`}>
          {treeLoad.error ? (
            <ErrorState message={treeLoad.error} onRetry={treeLoad.reload} />
          ) : treeLoad.loading && !treeLoad.data ? (
            <Loading rows={4} />
          ) : !treeLoad.data?.roots.length ? (
            <Empty title="No active employees in hierarchy" />
          ) : (
            <div className="space-y-3">
              {treeLoad.data.roots.map((root) => (
                <OrgNodeCard key={root.profile_id} node={root} />
              ))}
            </div>
          )}
        </Section>
      )}
    </div>
  );
};
