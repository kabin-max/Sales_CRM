import React from 'react';
import { Link } from 'react-router-dom';
import { Gavel } from '@phosphor-icons/react';
import { hrApi } from '@/lib/hrms/api';
import { Empty, ErrorState, fmtDate, fmtMoney, Loading, PageHeader, Section, useHrLoad } from './ui';

export const ApprovalsPage: React.FC = () => {
  const { data, error, loading, reload } = useHrLoad(() => hrApi.approvals(), [], 'approvals');
  if (error)
    return (
      <div className="crm-card">
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  if (loading && !data)
    return (
      <div className="crm-card">
        <Loading />
      </div>
    );
  if (!data) return null;
  const nothing = data.hiring_manager.length + data.final_approval.length + data.offers.length === 0;
  return (
    <>
      <PageHeader title="Approvals" subtitle="Hiring decisions waiting for you. Open a candidate to review interviews and evaluations before deciding." />
      {nothing ? (
        <div className="crm-card">
          <Empty icon={<Gavel size={36} weight="duotone" className="mb-2 text-slate-300" />} title="Nothing waiting for you" hint="Candidates appear here when they need your recommendation or approval." />
        </div>
      ) : (
        <>
          {data.hiring_manager.length > 0 && (
            <Section title="Hiring manager review">
              <Rows rows={data.hiring_manager.map((r) => ({ id: r.id, name: r.full_name, sub: `${r.application_code ?? ''} · ${r.job_title}`, since: r.since }))} cta="Review" />
            </Section>
          )}
          {data.final_approval.length > 0 && (
            <Section title="Final approval">
              <Rows
                rows={data.final_approval.map((r) => ({
                  id: r.id,
                  name: r.full_name,
                  sub: `${r.application_code ?? ''} · ${r.job_title}${r.proposed ? ` · proposed ${fmtMoney(r.proposed.basic_salary, r.proposed.currency)}` : ''}`,
                  since: r.since,
                }))}
                cta="Decide"
              />
            </Section>
          )}
          {data.offers.length > 0 && (
            <Section title="Offer letters to approve">
              <Rows rows={data.offers.map((o) => ({ id: o.application_id, name: o.full_name, sub: o.position, since: o.created_at }))} cta="Review offer" />
            </Section>
          )}
        </>
      )}
    </>
  );
};

const Rows: React.FC<{ rows: Array<{ id: string; name: string; sub: string; since: string | null }>; cta: string }> = ({ rows, cta }) => (
  <ul className="divide-y divide-slate-100">
    {rows.map((r) => (
      <li key={r.id + r.sub} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-900">{r.name}</div>
          <div className="text-[11px] text-slate-500">
            {r.sub} · waiting since {fmtDate(r.since)}
          </div>
        </div>
        <Link to={`/hr/recruitment/applications/${r.id}`} className="crm-btn-primary h-7 px-2.5 text-[11px]">
          {cta}
        </Link>
      </li>
    ))}
  </ul>
);
