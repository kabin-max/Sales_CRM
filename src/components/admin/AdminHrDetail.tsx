import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, FilePdf } from '@phosphor-icons/react';
import { useToast } from '@/context/ToastContext';
import type { AdminRecord } from '@/lib/adminList/types';
import { hrmsAvailable } from '@/lib/hrms/availability';
import { hrApi } from '@/lib/hrms/api';

type RowWithRaw = AdminRecord & { raw: Record<string, unknown> };

export const HrApplicationDetail: React.FC<{ row: RowWithRaw }> = ({ row }) => {
  const { showToast } = useToast();
  const [busyCv, setBusyCv] = useState(false);
  const raw = row.raw;
  const id = String(raw.id ?? row.id);
  const fullName = String(raw.full_name ?? 'Candidate');
  const email = String(raw.email ?? '—');
  const phone = raw.phone ? String(raw.phone) : '—';
  const code = raw.application_code ? String(raw.application_code) : null;
  const jobTitle =
    String(raw.job_title ?? (raw.careers as { title?: string } | undefined)?.title ?? 'Position');
  const pipelineStatus = raw.pipeline_status ? String(raw.pipeline_status) : null;
  const stage = String(pipelineStatus ? pipelineStatus.replace(/_/g, ' ') : raw.status ?? 'New');
  const legacyCvUrl = raw.cv_url ? String(raw.cv_url) : null;

  const openCv = async () => {
    if (hrmsAvailable()) {
      setBusyCv(true);
      try {
        const res = await hrApi.cvLink(id);
        window.open(res.url, '_blank', 'noopener,noreferrer');
        return;
      } catch (err) {
        if (!legacyCvUrl) {
          showToast(err instanceof Error ? err.message : 'Unable to open CV.', 'error');
          return;
        }
      } finally {
        setBusyCv(false);
      }
    }
    if (legacyCvUrl) {
      window.open(legacyCvUrl, '_blank', 'noopener,noreferrer');
    } else {
      showToast('No CV attached.', 'info');
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-sm font-bold text-slate-900">{fullName}</div>
            <div className="text-slate-600">{email}</div>
          </div>
          {code && <span className="crm-badge crm-badge-neutral font-mono">{code}</span>}
        </div>
        <dl className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200/70">
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Applied Role</dt>
            <dd className="mt-0.5 font-medium text-slate-900">{jobTitle}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Stage</dt>
            <dd className="mt-0.5 font-medium capitalize text-slate-900">{stage}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Phone</dt>
            <dd className="mt-0.5 text-slate-700">{phone}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Applied On</dt>
            <dd className="mt-0.5 text-slate-700">{row.date ? new Date(row.date).toLocaleDateString() : '—'}</dd>
          </div>
        </dl>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busyCv} onClick={openCv} className="crm-btn-secondary h-8">
          <FilePdf size={14} weight="duotone" /> {busyCv ? 'Opening CV…' : 'View CV'}
        </button>
        {hrmsAvailable() && (
          <Link to={`/hr/recruitment/applications/${id}`} className="crm-btn-primary h-8">
            Open Full Candidate Profile <ArrowUpRight size={14} weight="bold" />
          </Link>
        )}
      </div>
    </div>
  );
};

export const AdminCareerDetail: React.FC<{ row: RowWithRaw }> = ({ row }) => {
  const raw = row.raw;
  const id = String(raw.id ?? row.id);
  const title = String(raw.title ?? 'Job Opening');
  const dept = raw.department ? String(raw.department) : '—';
  const loc = raw.location ? String(raw.location) : '—';
  const type = raw.type ? String(raw.type) : '—';

  return (
    <div className="space-y-4 text-xs">
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
        <div className="text-sm font-bold text-slate-900">{title}</div>
        <dl className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200/70">
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Department</dt>
            <dd className="mt-0.5 text-slate-800">{dept}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Type / Location</dt>
            <dd className="mt-0.5 text-slate-800">{type} · {loc}</dd>
          </div>
        </dl>
      </div>
      {hrmsAvailable() && (
        <div className="flex flex-wrap gap-2">
          <Link to={`/hr/recruitment/jobs/${id}`} className="crm-btn-secondary h-8">
            Edit Job Opening
          </Link>
          <Link to={`/hr/recruitment/applications?job=${encodeURIComponent(id)}`} className="crm-btn-primary h-8">
            View Applicants <ArrowUpRight size={14} weight="bold" />
          </Link>
        </div>
      )}
    </div>
  );
};
