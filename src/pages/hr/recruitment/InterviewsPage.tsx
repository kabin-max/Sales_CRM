import React, { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarBlank, VideoCamera } from '@phosphor-icons/react';
import { hrApi, type InterviewListItem } from '@/lib/hrms/api';
import { EvaluationDialog } from './dialogs';
import { Badge, Empty, ErrorState, fmtDate, fmtTime, Loading, nepalToday, PageHeader, useHrLoad, useRecruitment } from './ui';

type Range = 'upcoming' | 'past' | 'all';

export const InterviewsPage: React.FC = () => {
  const { me } = useRecruitment();
  const [params, setParams] = useSearchParams();
  const mine = !me.can.manage_recruitment || params.get('mine') === '1';
  const range = (params.get('range') as Range) || 'upcoming';
  const today = nepalToday();
  const { data, error, loading, reload } = useHrLoad(
    () => hrApi.interviews({ mine, from: range === 'upcoming' ? today : undefined, to: range === 'past' ? today : undefined }),
    [mine, range, today],
    'interviews',
  );
  const [evaluate, setEvaluate] = useState<InterviewListItem | null>(null);

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const toEvaluate = (data ?? []).filter((iv) => iv.my_role === 'interviewer' && !iv.evaluated_by_me && iv.status !== 'cancelled' && iv.status !== 'no_show' && iv.date <= today);

  const byDay = useMemo(() => {
    const groups = new Map<string, InterviewListItem[]>();
    const list = [...(data ?? [])].sort((a, b) => (range === 'past' ? -1 : 1) * `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`));
    for (const iv of list) groups.set(iv.date, [...(groups.get(iv.date) ?? []), iv]);
    return [...groups.entries()];
  }, [data, range]);

  return (
    <>
      <PageHeader title={mine ? 'My interviews' : 'Interviews'} subtitle="Times are Nepal time. Submit your evaluation after each interview you take part in." />

      {toEvaluate.length > 0 && (
        <div className="crm-card border-amber-200 bg-amber-50/60 p-4">
          <div className="text-xs font-semibold text-amber-900">Waiting for your evaluation</div>
          <ul className="mt-2 space-y-1.5">
            {toEvaluate.map((iv) => (
              <li key={iv.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  <b>{iv.candidate_name}</b> — {iv.round_name}, {fmtDate(iv.date)}
                </span>
                <button className="crm-btn-primary h-7 px-2.5 text-[11px]" onClick={() => setEvaluate(iv)}>
                  Evaluate
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
          <div className="flex gap-2">
            <select className="crm-select" value={range} onChange={(e) => set('range', e.target.value === 'upcoming' ? '' : e.target.value)} aria-label="Date range">
              <option value="upcoming">Upcoming</option>
              <option value="past">Past</option>
              <option value="all">All</option>
            </select>
            {me.can.manage_recruitment && (
              <select className="crm-select" value={mine ? '1' : ''} onChange={(e) => set('mine', e.target.value)} aria-label="Whose interviews">
                <option value="">Everyone’s interviews</option>
                <option value="1">Only mine</option>
              </select>
            )}
          </div>
          <span className="text-xs text-slate-500 tabular-nums">{data?.length ?? 0} interviews</span>
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : loading && !data ? (
          <Loading />
        ) : byDay.length === 0 ? (
          <Empty icon={<CalendarBlank size={36} weight="duotone" className="mb-2 text-slate-300" />} title="No interviews" />
        ) : (
          <div className="divide-y divide-slate-100">
            {byDay.map(([day, items]) => (
              <div key={day} className="p-4">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  {day === today ? 'Today' : fmtDate(day)}
                </div>
                <ul className="space-y-2">
                  {items.map((iv) => (
                    <li key={iv.id} className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900">
                          {fmtTime(iv.start_time)} – {fmtTime(iv.end_time)} · {iv.candidate_name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {iv.round_name} · {iv.job_title} · {iv.mode === 'online' ? 'Online' : iv.location}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={iv.status === 'completed' ? 'emerald' : iv.status === 'scheduled' ? 'blue' : 'rose'}>{iv.status.replace('_', ' ')}</Badge>
                        <span className="text-[11px] text-slate-500">
                          {iv.evaluations_submitted}/{iv.interviewer_ids.length} evaluated
                        </span>
                        {iv.mode === 'online' && iv.meeting_url && iv.status === 'scheduled' && (
                          <a href={iv.meeting_url} target="_blank" rel="noopener noreferrer" className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                            <VideoCamera size={13} /> Join
                          </a>
                        )}
                        {iv.my_role === 'interviewer' && !iv.evaluated_by_me && iv.status !== 'cancelled' && iv.status !== 'no_show' && iv.date <= today && (
                          <button className="crm-btn-primary h-7 px-2.5 text-[11px]" onClick={() => setEvaluate(iv)}>
                            Evaluate
                          </button>
                        )}
                        <Link to={`/hr/recruitment/applications/${iv.application_id}`} className="crm-btn-ghost h-7 px-2.5 text-[11px]">
                          Candidate
                        </Link>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
      <EvaluationDialog interview={evaluate} candidateName={evaluate?.candidate_name} onClose={() => setEvaluate(null)} />
    </>
  );
};
