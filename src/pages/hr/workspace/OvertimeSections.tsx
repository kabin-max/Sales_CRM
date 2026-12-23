import React, { useState } from 'react';
import { CheckCircle, PaperPlaneTilt, XCircle } from '@phosphor-icons/react';
import { useToast } from '@/context/ToastContext';
import { hrApi, type OvertimeDay, type OvertimePreview, type OvertimeRequestView } from '@/lib/hrms/api';
import { Badge, Empty, Field, FormError, Modal, Section, fmtDate, fmtMoney, nepalToday, useSubmit } from '../recruitment/ui';

const hours = (minutes: number) => `${Math.round((minutes / 60) * 100) / 100}h`;
const monthText = (year: number, month: number) =>
  new Date(year, month - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

/** The month before the current one in Nepal, as YYYY-MM. */
export function previousMonth(): string {
  const [y, m] = nepalToday().split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

const StatusCell: React.FC<{ req: OvertimeRequestView }> = ({ req }) => {
  if (req.paid) return <Badge tone="emerald">Paid</Badge>;
  if (req.status === 'approved') return <Badge tone="emerald">Approved</Badge>;
  if (req.status === 'rejected') return <Badge tone="rose">Rejected</Badge>;
  return req.status === 'pending_hr' ? <Badge tone="blue">With HR</Badge> : <Badge tone="amber">With team lead</Badge>;
};

const ReviewTrail: React.FC<{ req: OvertimeRequestView }> = ({ req }) => (
  <div className="space-y-0.5 text-[11px] text-slate-500">
    {req.team_lead_decided_at && (
      <div>Team lead: {req.team_lead_name ?? 'Former employee'}{req.team_lead_note ? ` — ${req.team_lead_note}` : ''}</div>
    )}
    {req.hr_decided_at && <div>HR: {req.hr_name ?? 'Former employee'}{req.hr_note ? ` — ${req.hr_note}` : ''}</div>}
    {req.status === 'approved' && !req.paid && (
      <div>{req.payslip_code ? `In payslip ${req.payslip_code}` : 'Will be added to the next payroll'}</div>
    )}
    {req.paid && <div>Payslip {req.payslip_code}</div>}
    {!req.team_lead_decided_at && !req.hr_decided_at && <div>Not reviewed yet</div>}
  </div>
);

const DaysTable: React.FC<{ days: OvertimeDay[] }> = ({ days }) => (
  <div className="overflow-x-auto">
    <table className="crm-table">
      <thead>
        <tr>
          <th>Date</th>
          <th>Hours in office</th>
          <th>Daily limit</th>
          <th>Overtime</th>
        </tr>
      </thead>
      <tbody>
        {days.map((d) => (
          <tr key={d.date}>
            <td className="text-xs">{fmtDate(d.date)}</td>
            <td className="text-xs tabular-nums">{hours(d.worked_minutes)}</td>
            <td className="text-xs tabular-nums">{d.limit_hours}h</td>
            <td className="text-xs font-semibold tabular-nums">{hours(d.overtime_minutes)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

/**
 * Overtime part of My Attendance. The server works out the overtime of the
 * month on screen; the employee only presses the request button.
 */
export const MyOvertimeSection: React.FC<{
  preview: OvertimePreview;
  /** Last month's overtime, when it can still be requested and another month is open. */
  lastMonth: OvertimePreview | null;
  requests: OvertimeRequestView[];
  onOpenMonth: (month: string) => void;
  onChanged: () => void;
}> = ({ preview, lastMonth, requests, onOpenMonth, onChanged }) => {
  const { showToast } = useToast();
  const [note, setNote] = useState('');
  const { busy, error, submit } = useSubmit();
  const label = (month: string) => monthText(Number(month.slice(0, 4)), Number(month.slice(5)));

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!(await submit(() => hrApi.requestOvertime({ month: preview.month, note })))) return;
    setNote('');
    showToast('Overtime stipend requested', 'success');
    onChanged();
  };

  return (
    <Section title={`Overtime Stipend — ${label(preview.month)}`}>
      <div className="space-y-4">
        {lastMonth && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
            <span>You have {hours(lastMonth.overtime_minutes)} of overtime in {label(lastMonth.month)} that you have not requested yet.</span>
            <button type="button" onClick={() => onOpenMonth(lastMonth.month)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
              Open {label(lastMonth.month)}
            </button>
          </div>
        )}

        {preview.overtime_minutes > 0 && (
          <p className="text-xs text-slate-700">
            <strong>{hours(preview.overtime_minutes)}</strong> beyond your daily limit ({preview.threshold_hours} office hours), on {preview.days.length} day{preview.days.length === 1 ? '' : 's'}
            {preview.hourly_rate > 0 ? (
              <> · estimated stipend <strong>{fmtMoney(preview.amount, preview.currency)}</strong> before tax</>
            ) : (
              ' · HR has not set up your salary yet, so there is no estimate'
            )}
          </p>
        )}
        {preview.blocked_reason ? (
          <p className="text-xs text-slate-500">{preview.blocked_reason}</p>
        ) : (
          <form onSubmit={send} className="space-y-3">
            <FormError message={error} />
            <Field label="Note for the reviewers (optional)">
              <textarea className="crm-textarea w-full" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <button type="submit" disabled={busy} className="crm-btn-primary">
              <PaperPlaneTilt size={14} weight="bold" /> {busy ? 'Sending…' : 'Request overtime stipend'}
            </button>
          </form>
        )}

        {requests.length > 0 && (
          <div className="overflow-x-auto -mx-4">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Requested month</th>
                  <th>Overtime</th>
                  <th>Stipend</th>
                  <th>Status</th>
                  <th>Review</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id}>
                    <td className="font-semibold text-slate-900">{monthText(r.year, r.month)}</td>
                    <td className="text-xs tabular-nums">{hours(r.overtime_minutes)}</td>
                    <td className="text-xs tabular-nums">{r.amount ? fmtMoney(r.amount, r.currency) : '—'}</td>
                    <td><StatusCell req={r} /></td>
                    <td><ReviewTrail req={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Section>
  );
};

/** Review list for team leads (Team page) and HR administrators (Payroll page). */
export const OvertimeReviewSection: React.FC<{ requests: OvertimeRequestView[]; onChanged: () => void; className?: string }> = ({ requests, onChanged, className }) => {
  const { showToast } = useToast();
  const [openId, setOpenId] = useState<string | null>(null);
  const selected = requests.find((r) => r.id === openId);
  const showPay = requests.some((r) => r.amount !== null);

  return (
    <Section title="Overtime Stipend Requests" className={className}>
      {!requests.length ? (
        <Empty title="No overtime requests" />
      ) : (
        <div className="overflow-x-auto -mx-4">
          <table className="crm-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Month</th>
                <th>Overtime</th>
                {showPay && <th>Stipend</th>}
                <th>Status</th>
                <th>Review</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td>
                    <div className="font-semibold text-slate-900">{r.employee_name}</div>
                    <div className="text-[11px] capitalize text-slate-500">{r.department_code}</div>
                  </td>
                  <td className="text-xs">{monthText(r.year, r.month)}</td>
                  <td className="text-xs tabular-nums">{hours(r.overtime_minutes)} · {r.days.length} day{r.days.length === 1 ? '' : 's'}</td>
                  {showPay && <td className="text-xs tabular-nums">{r.amount ? fmtMoney(r.amount, r.currency) : 'Salary not set'}</td>}
                  <td><StatusCell req={r} /></td>
                  <td><ReviewTrail req={r} /></td>
                  <td className="text-right">
                    <button type="button" onClick={() => setOpenId(r.id)} className={`${r.can_review ? 'crm-btn-primary' : 'crm-btn-secondary'} h-7 px-2.5 text-[11px]`}>
                      {r.can_review ? 'Review' : 'View'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {selected && (
        <OvertimeReviewModal
          key={selected.id}
          req={selected}
          onClose={() => setOpenId(null)}
          onDecided={(message) => {
            setOpenId(null);
            showToast(message, 'success');
            onChanged();
          }}
        />
      )}
    </Section>
  );
};

const OvertimeReviewModal: React.FC<{ req: OvertimeRequestView; onClose: () => void; onDecided: (message: string) => void }> = ({ req, onClose, onDecided }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [note, setNote] = useState('');
  const decide = async (decision: 'approve' | 'reject') => {
    const res = await submit(() => hrApi.decideOvertime(req.id, { decision, note }));
    if (!res) return;
    onDecided(res.status === 'pending_hr' ? 'Approved and sent to HR' : res.status === 'approved' ? 'Overtime stipend approved' : 'Overtime stipend rejected');
  };
  return (
    <Modal open title={`Overtime — ${req.employee_name}, ${monthText(req.year, req.month)}`} onClose={onClose} busy={busy}>
      <div className="space-y-3">
        <FormError message={error} />
        <p className="text-xs text-slate-700">
          <strong>{hours(req.overtime_minutes)}</strong> beyond the daily limit ({req.threshold_hours} office hours)
          {req.amount ? (
            <> · <strong>{fmtMoney(req.amount, req.currency)}</strong> at {fmtMoney(req.hourly_rate, req.currency)} per hour</>
          ) : null}
        </p>
        {req.note && <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">{req.note}</p>}
        <div className="max-h-64 overflow-y-auto"><DaysTable days={req.days} /></div>
        {req.can_review ? (
          <>
            <Field label="Note to the employee" hint="Required when rejecting." error={fields.note}>
              <textarea className="crm-textarea w-full" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={busy} onClick={() => decide('reject')} className="crm-btn-secondary text-rose-600">
                <XCircle size={14} weight="bold" /> Reject
              </button>
              <button type="button" disabled={busy} onClick={() => decide('approve')} className="crm-btn-primary">
                <CheckCircle size={14} weight="bold" /> {req.status === 'pending_team_lead' ? 'Approve and send to HR' : 'Approve stipend'}
              </button>
            </div>
          </>
        ) : (
          <ReviewTrail req={req} />
        )}
      </div>
    </Modal>
  );
};
