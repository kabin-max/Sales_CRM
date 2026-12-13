import React, { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Kanban, MagnifyingGlass, Rows, Users } from '@phosphor-icons/react';
import { EXCEPTION_STATUSES, hrApi, PIPELINE_STATUSES, STATUS_LABELS, type ApplicationSummary, type PipelineStatus } from '@/lib/hrms/api';
import { Empty, ErrorState, fmtDate, fmtTime, Loading, PageHeader, StatusBadge, useHrLoad } from './ui';

const ALL_STATUSES: PipelineStatus[] = [...PIPELINE_STATUSES, ...EXCEPTION_STATUSES];

export const ApplicationsPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') ?? '') as PipelineStatus | '';
  const careerId = params.get('job') ?? '';
  const view = params.get('view') === 'board' ? 'board' : 'table';
  const [q, setQ] = useState(params.get('q') ?? '');

  const jobs = useHrLoad(() => hrApi.jobs(), []);
  const apps = useHrLoad(() => hrApi.applications({ career_id: careerId || undefined, status: view === 'board' ? '' : status }), [careerId, status, view]);

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = apps.data ?? [];
    if (!term) return list;
    return list.filter((a) =>
      [a.full_name, a.email, a.phone ?? '', a.application_code ?? '', a.job_title, a.skills.join(' ')].some((v) => v.toLowerCase().includes(term)),
    );
  }, [apps.data, q]);

  return (
    <>
      <PageHeader title="Candidates" subtitle="Everyone who applied through the careers page, in one pipeline." />
      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative">
              <MagnifyingGlass size={14} weight="bold" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                className="crm-input w-full pl-8 sm:w-64"
                placeholder="Search name, email, code, skill…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Search candidates"
              />
            </div>
            <select className="crm-select" value={careerId} onChange={(e) => set('job', e.target.value)} aria-label="Filter by job">
              <option value="">All job openings</option>
              {(jobs.data ?? []).map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                  {j.job_code ? ` (${j.job_code})` : ''}
                </option>
              ))}
            </select>
            {view === 'table' && (
              <select className="crm-select" value={status} onChange={(e) => set('status', e.target.value)} aria-label="Filter by status">
                <option value="">All statuses</option>
                {ALL_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium tabular-nums text-slate-500">
              {filtered.length} {filtered.length === 1 ? 'candidate' : 'candidates'}
            </span>
            <div className="flex rounded-lg border border-slate-200 p-0.5" role="group" aria-label="View">
              <button type="button" className={`crm-icon-btn ${view === 'table' ? 'bg-slate-100 text-slate-900' : ''}`} onClick={() => set('view', '')} aria-pressed={view === 'table'} title="Table">
                <Rows size={15} />
              </button>
              <button type="button" className={`crm-icon-btn ${view === 'board' ? 'bg-slate-100 text-slate-900' : ''}`} onClick={() => set('view', 'board')} aria-pressed={view === 'board'} title="Pipeline board">
                <Kanban size={15} />
              </button>
            </div>
          </div>
        </div>

        {apps.error ? (
          <ErrorState message={apps.error} onRetry={apps.reload} />
        ) : apps.loading && !apps.data ? (
          <Loading />
        ) : filtered.length === 0 ? (
          <Empty icon={<Users size={36} weight="duotone" className="mb-2 text-slate-300" />} title="No candidates found" hint="Applications from the careers page appear here as soon as they are submitted." />
        ) : view === 'board' ? (
          <Board apps={filtered} />
        ) : (
          <Table apps={filtered} />
        )}
      </div>
    </>
  );
};

const Table: React.FC<{ apps: ApplicationSummary[] }> = ({ apps }) => (
  <div className="overflow-x-auto">
    <table className="crm-table">
      <thead>
        <tr>
          <th>Candidate</th>
          <th>Position</th>
          <th>Status</th>
          <th>Next interview</th>
          <th>Recruiter</th>
          <th>Applied</th>
        </tr>
      </thead>
      <tbody>
        {apps.map((a) => (
          <tr key={a.id}>
            <td>
              <Link to={`/hr/recruitment/applications/${a.id}`} className="font-semibold text-slate-900 hover:text-blue-700">
                {a.full_name}
              </Link>
              <div className="text-[11px] text-slate-500">
                {a.application_code ?? '—'} · {a.email}
              </div>
            </td>
            <td>
              <div className="text-slate-800">{a.job_title}</div>
              {a.department && <div className="text-[11px] text-slate-500">{a.department}</div>}
            </td>
            <td>
              <StatusBadge status={a.pipeline_status} />
            </td>
            <td className="text-[11px] text-slate-600">
              {a.next_interview ? `${fmtDate(a.next_interview.date)}, ${fmtTime(a.next_interview.start_time)} · ${a.next_interview.round_name}` : '—'}
            </td>
            <td className="text-[11px] text-slate-600">{a.recruiter_name ?? 'Unassigned'}</td>
            <td className="font-mono text-[11px] tabular-nums text-slate-500">{fmtDate(a.created_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

/**
 * Read-only board: cards link to the profile, where status changes happen
 * through the guarded actions (drag-to-move would skip screening, interviews
 * and approvals).
 */
const Board: React.FC<{ apps: ApplicationSummary[] }> = ({ apps }) => {
  const columns = ALL_STATUSES.filter((s) => s !== 'withdrawn' || apps.some((a) => a.pipeline_status === s));
  return (
    <div className="flex gap-3 overflow-x-auto p-4">
      {columns.map((s) => {
        const items = apps.filter((a) => a.pipeline_status === s);
        return (
          <div key={s} className="w-56 shrink-0 rounded-lg bg-slate-50 p-2">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{STATUS_LABELS[s]}</span>
              <span className="text-[11px] font-semibold tabular-nums text-slate-400">{items.length}</span>
            </div>
            <div className="space-y-2">
              {items.map((a) => (
                <Link key={a.id} to={`/hr/recruitment/applications/${a.id}`} className="block rounded-md border border-slate-200 bg-white p-2.5 shadow-sm hover:border-blue-300">
                  <div className="truncate text-xs font-semibold text-slate-900">{a.full_name}</div>
                  <div className="truncate text-[11px] text-slate-500">{a.job_title}</div>
                  {a.next_interview && (
                    <div className="mt-1 text-[10px] text-blue-700">
                      {fmtDate(a.next_interview.date)} · {fmtTime(a.next_interview.start_time)}
                    </div>
                  )}
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
};
