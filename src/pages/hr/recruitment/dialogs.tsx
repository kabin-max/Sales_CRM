/**
 * Recruitment dialogs. Each submits exactly one server action; the server
 * validates and authorizes it, and its field errors are shown inline.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash } from '@phosphor-icons/react';
import {
  EMPLOYMENT_TYPES,
  EMPLOYMENT_TYPE_LABELS,
  EVALUATION_CRITERIA,
  evaluationFormFor,
  hrApi,
  INTERVIEW_TYPES,
  type Allowance,
  type ApplicationDetail,
  type Compensation,
  type EmailTemplate,
  type Interview,
  type OfferDetails,
} from '@/lib/hrms/api';
import { useToast } from '@/context/ToastContext';
import { Field, FormError, Modal, nepalToday, PeoplePicker, PersonSelect, useRecruitment, useSubmit } from './ui';

type Done = () => void;

const Footer: React.FC<{ onCancel: Done; busy: boolean; label: string; tone?: 'primary' | 'danger'; form: string; disabled?: boolean }> = ({ onCancel, busy, label, tone = 'primary', form, disabled }) => (
  <>
    <button type="button" className="crm-btn-secondary" onClick={onCancel} disabled={busy}>
      Cancel
    </button>
    <button type="submit" form={form} className={tone === 'danger' ? 'crm-btn-danger' : 'crm-btn-primary'} disabled={busy || disabled}>
      {busy ? 'Saving…' : label}
    </button>
  </>
);

// ---- reason-based actions ------------------------------------------------------

export type ReasonAction = 'hold' | 'resume' | 'reject' | 'withdraw' | 'reopen' | 'note' | 'shortlist';

const REASON_COPY: Record<ReasonAction, { title: string; label: string; required: boolean; button: string; hint?: string; danger?: boolean }> = {
  hold: { title: 'Put on hold', label: 'Reason for the hold', required: true, button: 'Put on hold' },
  resume: { title: 'Resume application', label: 'Note (optional)', required: false, button: 'Resume' },
  reject: {
    title: 'Reject candidate',
    label: 'Internal rejection reason',
    required: true,
    button: 'Reject',
    danger: true,
    hint: 'Kept internal. It is never included in any email to the candidate. Send the rejection email separately after rejecting.',
  },
  withdraw: { title: 'Candidate withdrew', label: 'How did the candidate withdraw?', required: true, button: 'Mark withdrawn', danger: true },
  reopen: { title: 'Reopen application', label: 'Reason to reopen', required: true, button: 'Reopen for screening' },
  note: { title: 'Add internal note', label: 'Note', required: true, button: 'Add note', hint: 'Visible to the HR team only.' },
  shortlist: { title: 'Shortlist for interview', label: 'Note (optional)', required: false, button: 'Shortlist' },
};

export const ReasonDialog: React.FC<{ appId: string; version?: number; action: ReasonAction | null; onClose: Done }> = ({ appId, version, action, onClose }) => {
  const [reason, setReason] = useState('');
  const { busy, error, fields, submit, reset } = useSubmit();
  const { showToast } = useToast();
  useEffect(() => {
    setReason('');
    reset();
  }, [action, reset]);
  if (!action) return null;
  const copy = REASON_COPY[action];
  return (
    <Modal open title={copy.title} onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label={copy.button} tone={copy.danger ? 'danger' : 'primary'} form="reason-form" />}>
      <form
        id="reason-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await submit(() => hrApi.action(appId, { action, reason: reason.trim() || undefined, version }));
          if (ok) {
            showToast(`${copy.button}: done`);
            onClose();
          }
        }}
      >
        <FormError message={error} />
        <Field label={copy.label} required={copy.required} error={fields.reason} hint={copy.hint}>
          <textarea className="crm-textarea w-full" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
      </form>
    </Modal>
  );
};

// ---- screening ---------------------------------------------------------------------

const SCREEN_CRITERIA: Array<[string, string]> = [
  ['education', 'Education'],
  ['experience', 'Work experience'],
  ['technical_skills', 'Technical skills'],
  ['qualifications', 'Required qualifications'],
  ['communication', 'Communication (application quality)'],
  ['eligibility', 'Eligibility for the role'],
];

export const ScreeningDialog: React.FC<{ detail: ApplicationDetail; open: boolean; onClose: Done }> = ({ detail, open, onClose }) => {
  const prev = detail.application.screening;
  const [decision, setDecision] = useState<'suitable' | 'unsuitable' | ''>(prev?.decision ?? '');
  const [notes, setNotes] = useState(prev?.notes ?? '');
  const [criteria, setCriteria] = useState<Record<string, string>>((prev?.criteria as Record<string, string>) ?? {});
  const { busy, error, fields, submit } = useSubmit();
  return (
    <Modal open={open} title="HR screening" size="lg" onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label="Save screening" form="screen-form" />}>
      <form
        id="screen-form"
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await submit(() => hrApi.action(detail.application.id!, { action: 'screen', decision, notes, criteria, version: detail.application.version }));
          if (ok) onClose();
        }}
      >
        <FormError message={error} />
        <p className="text-xs text-slate-500">Rate the application against the job requirements. Shortlisting needs a “suitable” decision.</p>
        <div className="overflow-x-auto">
          <table className="crm-table">
            <thead>
              <tr>
                <th>Criterion</th>
                <th className="text-center">Meets</th>
                <th className="text-center">Partly</th>
                <th className="text-center">Not met</th>
              </tr>
            </thead>
            <tbody>
              {SCREEN_CRITERIA.map(([key, label]) => (
                <tr key={key}>
                  <td>{label}</td>
                  {(['meets', 'partial', 'not_met'] as const).map((v) => (
                    <td key={v} className="text-center">
                      <input
                        type="radio"
                        name={`c-${key}`}
                        aria-label={`${label}: ${v}`}
                        checked={criteria[key] === v}
                        onChange={() => setCriteria({ ...criteria, [key]: v })}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Field label="Decision" required error={fields.decision}>
          <div className="flex gap-4 text-xs">
            {(['suitable', 'unsuitable'] as const).map((v) => (
              <label key={v} className="flex items-center gap-1.5">
                <input type="radio" name="decision" checked={decision === v} onChange={() => setDecision(v)} />
                {v === 'suitable' ? 'Suitable — can be shortlisted' : 'Not suitable'}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Screening notes" required error={fields.notes}>
          <textarea className="crm-textarea w-full" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
};

// ---- interviews -------------------------------------------------------------------

const TYPE_LABEL: Record<string, string> = { hr: 'HR interview', technical: 'Technical interview', practical: 'Practical test', management: 'Management interview', other: 'Other' };

export const InterviewDialog: React.FC<{
  appId: string;
  interview?: Interview | null;
  /** Suggested panel for a new interview (the candidate's hiring manager). */
  defaultInterviewerIds?: string[];
  open: boolean;
  onClose: Done;
}> = ({ appId, interview, defaultInterviewerIds = [], open, onClose }) => {
  const editing = Boolean(interview);
  const [form, setForm] = useState({
    interview_type: interview?.interview_type ?? 'hr',
    round_name: interview?.round_name ?? '',
    date: interview?.date ?? nepalToday(1),
    start_time: interview?.start_time ?? '10:00',
    end_time: interview?.end_time ?? '11:00',
    mode: interview?.mode ?? 'online',
    meeting_url: interview?.meeting_url ?? '',
    location: interview?.location ?? '',
    interviewer_ids: interview?.interviewer_ids ?? defaultInterviewerIds,
    instructions: interview?.instructions ?? '',
    reason: '',
    send: true,
  });
  const [preview, setPreview] = useState<{ subject: string; text: string } | null>(null);
  const { busy, error, fields, submit } = useSubmit();
  const { showToast } = useToast();
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const payload = () => ({
    application_id: appId,
    interview_type: form.interview_type,
    round_name: form.round_name.trim() || undefined,
    date: form.date,
    start_time: form.start_time,
    end_time: form.end_time,
    mode: form.mode,
    meeting_url: form.mode === 'online' ? form.meeting_url.trim() : undefined,
    location: form.mode === 'offline' ? form.location.trim() : undefined,
    interviewer_ids: form.interviewer_ids,
    instructions: form.instructions.trim() || undefined,
  });

  const showPreview = async () => {
    const res = await submit(() =>
      hrApi.previewEmail(appId, {
        template_key: editing ? 'interview_rescheduled' : 'interview_invitation',
        context: {
          interview_round: form.round_name || TYPE_LABEL[form.interview_type],
          interview_date: form.date,
          interview_time: `${form.start_time} – ${form.end_time}`,
          interview_mode: form.mode === 'online' ? 'Online' : 'In person',
          meeting_details: form.mode === 'online' ? form.meeting_url : form.location,
          interview_instructions: form.instructions,
        },
      }),
    );
    if (res) setPreview({ subject: res.subject, text: res.text });
  };

  return (
    <Modal
      open={open}
      title={editing ? 'Reschedule interview' : 'Schedule interview'}
      size="lg"
      onClose={onClose}
      busy={busy}
      footer={<Footer onCancel={onClose} busy={busy} label={editing ? 'Reschedule' : 'Schedule'} form="iv-form" />}
    >
      <form
        id="iv-form"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await submit(() =>
            editing
              ? hrApi.reschedule(interview!.id, { ...payload(), reason: form.reason, notify_candidate: form.send })
              : hrApi.schedule({ ...payload(), send_invitation: form.send }),
          );
          if (ok) {
            showToast(editing ? 'Interview rescheduled' : 'Interview scheduled');
            onClose();
          }
        }}
      >
        <div className="sm:col-span-2">
          <FormError message={error} />
        </div>
        {!editing && (
          <Field label="Interview type" required error={fields.interview_type}>
            <select className="crm-select w-full" value={form.interview_type} onChange={(e) => set('interview_type', e.target.value as Interview['interview_type'])}>
              {INTERVIEW_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </Field>
        )}
        {!editing && (
          <Field label="Round name" hint="Optional, e.g. “Second technical round”" error={fields.round_name}>
            <input className="crm-input w-full" value={form.round_name} onChange={(e) => set('round_name', e.target.value)} />
          </Field>
        )}
        <Field label="Date (Nepal time)" required error={fields.date}>
          <input type="date" className="crm-input w-full" min={nepalToday()} value={form.date} onChange={(e) => set('date', e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Start" required error={fields.start_time}>
            <input type="time" className="crm-input w-full" value={form.start_time} onChange={(e) => set('start_time', e.target.value)} />
          </Field>
          <Field label="End" required error={fields.end_time}>
            <input type="time" className="crm-input w-full" value={form.end_time} onChange={(e) => set('end_time', e.target.value)} />
          </Field>
        </div>
        <Field label="Mode" required error={fields.mode}>
          <select className="crm-select w-full" value={form.mode} onChange={(e) => set('mode', e.target.value as 'online' | 'offline')}>
            <option value="online">Online</option>
            <option value="offline">In person</option>
          </select>
        </Field>
        {form.mode === 'online' ? (
          <Field label="Meeting link" required error={fields.meeting_url}>
            <input type="url" className="crm-input w-full" placeholder="https://meet.google.com/…" value={form.meeting_url} onChange={(e) => set('meeting_url', e.target.value)} />
          </Field>
        ) : (
          <Field label="Location" required error={fields.location}>
            <input className="crm-input w-full" value={form.location} onChange={(e) => set('location', e.target.value)} />
          </Field>
        )}
        <Field label="Interviewers" required error={fields.interviewer_ids} className="sm:col-span-2">
          <PeoplePicker value={form.interviewer_ids} onChange={(ids) => set('interviewer_ids', ids)} label="Add an interviewer" hiringPanelOnly />
        </Field>
        <Field label="Instructions for the candidate" className="sm:col-span-2" error={fields.instructions}>
          <textarea className="crm-textarea w-full" rows={3} value={form.instructions} onChange={(e) => set('instructions', e.target.value)} />
        </Field>
        {editing && (
          <Field label="Reason for rescheduling" required className="sm:col-span-2" error={fields.reason}>
            <input className="crm-input w-full" value={form.reason} onChange={(e) => set('reason', e.target.value)} />
          </Field>
        )}
        <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={form.send} onChange={(e) => set('send', e.target.checked)} />
            Email the candidate {editing ? 'the new schedule' : 'an invitation'}
          </label>
          <button type="button" className="crm-btn-ghost" onClick={showPreview} disabled={busy}>
            Preview email
          </button>
        </div>
        {preview && (
          <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-800">{preview.subject}</div>
            <pre className="mt-2 whitespace-pre-wrap font-sans text-xs text-slate-700">{preview.text}</pre>
          </div>
        )}
      </form>
    </Modal>
  );
};

export const CancelInterviewDialog: React.FC<{ interview: Interview | null; onClose: Done }> = ({ interview, onClose }) => {
  const [reason, setReason] = useState('');
  const [notify, setNotify] = useState(true);
  const { busy, error, fields, submit } = useSubmit();
  if (!interview) return null;
  return (
    <Modal open title="Cancel interview" onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label="Cancel interview" tone="danger" form="cancel-iv" />}>
      <form
        id="cancel-iv"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await submit(() => hrApi.cancelInterview(interview.id, { reason, notify_candidate: notify }))) onClose();
        }}
      >
        <FormError message={error} />
        <Field label="Reason" required error={fields.reason}>
          <input className="crm-input w-full" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
        <label className="flex items-center gap-2 text-xs text-slate-700">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          Tell the candidate it is cancelled (the reason is not included)
        </label>
      </form>
    </Modal>
  );
};

export const CompleteInterviewDialog: React.FC<{ interview: Interview | null; onClose: Done }> = ({ interview, onClose }) => {
  const [outcome, setOutcome] = useState<'completed' | 'no_show'>('completed');
  const [note, setNote] = useState('');
  const { busy, error, submit } = useSubmit();
  if (!interview) return null;
  return (
    <Modal open title="Record interview outcome" onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label="Save" form="complete-iv" />}>
      <form
        id="complete-iv"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await submit(() => hrApi.completeInterview(interview.id, { outcome, note: note || undefined }))) onClose();
        }}
      >
        <FormError message={error} />
        <div className="flex gap-4 text-xs">
          <label className="flex items-center gap-1.5">
            <input type="radio" checked={outcome === 'completed'} onChange={() => setOutcome('completed')} /> Interview took place
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" checked={outcome === 'no_show'} onChange={() => setOutcome('no_show')} /> Candidate did not attend
          </label>
        </div>
        <Field label="Note (optional)">
          <input className="crm-input w-full" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
};

// ---- evaluation ---------------------------------------------------------------------

export const EvaluationDialog: React.FC<{ interview: Pick<Interview, 'id' | 'interview_type' | 'round_name'> | null; candidateName?: string; onClose: Done }> = ({
  interview,
  candidateName,
  onClose,
}) => {
  const form = interview ? evaluationFormFor(interview.interview_type) : 'general';
  const criteria = EVALUATION_CRITERIA[form];
  const [scores, setScores] = useState<Record<string, number>>({});
  const [text, setText] = useState({ feedback: '', strengths: '', weaknesses: '', recommendation: '', salary_expectation: '' });
  const { busy, error, fields, submit } = useSubmit();
  const { showToast } = useToast();
  const avg = useMemo(() => {
    const vals = criteria.map((c) => scores[c.key]).filter(Boolean);
    return vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2) : '—';
  }, [scores, criteria]);
  if (!interview) return null;
  return (
    <Modal
      open
      title={`Evaluation — ${interview.round_name}${candidateName ? `: ${candidateName}` : ''}`}
      size="lg"
      onClose={onClose}
      busy={busy}
      footer={<Footer onCancel={onClose} busy={busy} label="Submit evaluation" form="eval-form" />}
    >
      <form
        id="eval-form"
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await submit(() =>
            hrApi.evaluate(interview.id, {
              scores,
              feedback: text.feedback,
              strengths: text.strengths,
              weaknesses: text.weaknesses,
              recommendation: text.recommendation,
              salary_expectation: form === 'hr' ? text.salary_expectation || undefined : undefined,
            }),
          );
          if (ok) {
            showToast('Evaluation submitted');
            onClose();
          }
        }}
      >
        <FormError message={error} />
        <p className="text-xs text-slate-500">
          Score each area from 1 (poor) to 5 (excellent). Your evaluation goes to HR and the hiring manager; it does not decide the outcome on its own, and it is never
          shown to the candidate. It cannot be changed after you submit.
        </p>
        <div className="space-y-2">
          {criteria.map((c) => (
            <div key={c.key} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-xs text-slate-700">{c.label}</span>
              <div className="flex gap-1" role="radiogroup" aria-label={c.label}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={scores[c.key] === n}
                    className={`h-8 w-8 rounded-md border text-xs font-semibold ${scores[c.key] === n ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-200 text-slate-600 hover:border-blue-300'}`}
                    onClick={() => setScores({ ...scores, [c.key]: n })}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {fields.scores && <p className="text-[11px] text-rose-600">{fields.scores}</p>}
          <div className="text-right text-xs text-slate-500">
            Overall score: <span className="font-semibold text-slate-900">{avg}</span>
          </div>
        </div>
        {form === 'hr' && (
          <Field label="Candidate's salary expectation" error={fields.salary_expectation}>
            <input className="crm-input w-full" value={text.salary_expectation} onChange={(e) => setText({ ...text, salary_expectation: e.target.value })} />
          </Field>
        )}
        <Field label="Written feedback" required error={fields.feedback}>
          <textarea className="crm-textarea w-full" rows={3} value={text.feedback} onChange={(e) => setText({ ...text, feedback: e.target.value })} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Strengths" required error={fields.strengths}>
            <textarea className="crm-textarea w-full" rows={3} value={text.strengths} onChange={(e) => setText({ ...text, strengths: e.target.value })} />
          </Field>
          <Field label="Weaknesses" required error={fields.weaknesses}>
            <textarea className="crm-textarea w-full" rows={3} value={text.weaknesses} onChange={(e) => setText({ ...text, weaknesses: e.target.value })} />
          </Field>
        </div>
        <Field label="Your recommendation" required error={fields.recommendation}>
          <select className="crm-select w-full" value={text.recommendation} onChange={(e) => setText({ ...text, recommendation: e.target.value })}>
            <option value="">Choose…</option>
            <option value="select">Recommend selection</option>
            <option value="further_evaluation">Needs further evaluation</option>
            <option value="reject">Recommend rejection</option>
          </select>
        </Field>
      </form>
    </Modal>
  );
};

// ---- compensation -------------------------------------------------------------------

export const emptyCompensation = (): Compensation => ({ currency: 'NPR', basic_salary: 0, allowances: [], notes: null });

export const CompensationEditor: React.FC<{ value: Compensation; onChange: (c: Compensation) => void; errors?: Record<string, string> }> = ({ value, onChange, errors = {} }) => {
  const total = value.basic_salary + value.allowances.reduce((a, b) => a + (Number(b.amount) || 0), 0);
  const setAllowance = (i: number, patch: Partial<Allowance>) => onChange({ ...value, allowances: value.allowances.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        <Field label="Currency">
          <input className="crm-input w-full" value={value.currency} maxLength={3} onChange={(e) => onChange({ ...value, currency: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="Basic salary (monthly)" required className="col-span-2" error={errors['proposed_compensation.basic_salary'] ?? errors.basic_salary}>
          <input type="number" min={0} className="crm-input w-full" value={value.basic_salary || ''} onChange={(e) => onChange({ ...value, basic_salary: Number(e.target.value) })} />
        </Field>
      </div>
      {value.allowances.map((a, i) => (
        <div key={i} className="flex items-end gap-2">
          <Field label={i === 0 ? 'Allowance' : ''} className="flex-1">
            <input className="crm-input w-full" placeholder="e.g. Transport" value={a.name} onChange={(e) => setAllowance(i, { name: e.target.value })} />
          </Field>
          <Field label={i === 0 ? 'Amount' : ''} className="w-32">
            <input type="number" min={0} className="crm-input w-full" value={a.amount || ''} onChange={(e) => setAllowance(i, { amount: Number(e.target.value) })} />
          </Field>
          <button type="button" className="crm-icon-btn mb-0.5" aria-label="Remove allowance" onClick={() => onChange({ ...value, allowances: value.allowances.filter((_, j) => j !== i) })}>
            <Trash size={14} />
          </button>
        </div>
      ))}
      <div className="flex items-center justify-between">
        <button type="button" className="crm-btn-ghost" onClick={() => onChange({ ...value, allowances: [...value.allowances, { name: '', amount: 0 }] })}>
          <Plus size={13} weight="bold" /> Add allowance
        </button>
        <span className="text-xs text-slate-500">
          Gross monthly: <span className="font-semibold text-slate-900">{value.currency} {total.toLocaleString('en-IN')}</span>
        </span>
      </div>
    </div>
  );
};

// ---- decisions ------------------------------------------------------------------------

export const HmDecisionDialog: React.FC<{ detail: ApplicationDetail; open: boolean; onClose: Done }> = ({ detail, open, onClose }) => {
  const [decision, setDecision] = useState('');
  const [justification, setJustification] = useState('');
  const [withComp, setWithComp] = useState(false);
  const [comp, setComp] = useState<Compensation>(emptyCompensation);
  const { busy, error, fields, submit } = useSubmit();
  return (
    <Modal open={open} title="Hiring decision" size="lg" onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label="Record decision" form="hm-form" />}>
      <form
        id="hm-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await submit(() =>
            hrApi.hmDecision(detail.application.id!, { decision, justification, proposed_compensation: decision === 'recommend_select' && withComp ? comp : null }),
          );
          if (ok) onClose();
        }}
      >
        <FormError message={error} />
        <p className="text-xs text-slate-500">
          Review the {detail.evaluations.length} interview evaluation{detail.evaluations.length === 1 ? '' : 's'} first. A recommendation goes to HR, then to management for final approval.
        </p>
        <Field label="Decision" required error={fields.decision}>
          <select className="crm-select w-full" value={decision} onChange={(e) => setDecision(e.target.value)}>
            <option value="">Choose…</option>
            <option value="recommend_select">Select candidate (approve hire)</option>
            <option value="request_interview">Request another interview round</option>
            <option value="hold">Put on hold</option>
            <option value="recommend_reject">Reject candidate</option>
          </select>
        </Field>
        <Field label="Justification" required error={fields.justification}>
          <textarea className="crm-textarea w-full" rows={4} value={justification} onChange={(e) => setJustification(e.target.value)} />
        </Field>
        {decision === 'recommend_select' && (
          <div className="rounded-lg border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input type="checkbox" checked={withComp} onChange={(e) => setWithComp(e.target.checked)} /> Propose a salary
            </label>
            {withComp && (
              <div className="mt-3">
                <CompensationEditor value={comp} onChange={setComp} errors={fields} />
              </div>
            )}
          </div>
        )}
      </form>
    </Modal>
  );
};

export const SubmitApprovalDialog: React.FC<{ detail: ApplicationDetail; open: boolean; onClose: Done }> = ({ detail, open, onClose }) => {
  const hmProposal = [...detail.decisions].reverse().find((d) => d.stage === 'hiring_manager' && d.proposed_compensation)?.proposed_compensation;
  const [comp, setComp] = useState<Compensation>(hmProposal ?? emptyCompensation());
  const [justification, setJustification] = useState('');
  const { busy, error, fields, submit } = useSubmit();
  return (
    <Modal open={open} title="Send for final approval" size="lg" onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label="Send for approval" form="approval-form" />}>
      <form
        id="approval-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await submit(() => hrApi.submitForApproval(detail.application.id!, { justification, proposed_compensation: comp }))) onClose();
        }}
      >
        <FormError message={error} />
        <p className="text-xs text-slate-500">Authorized management will see the evaluations, the hiring manager’s recommendation and this proposal.</p>
        <CompensationEditor value={comp} onChange={setComp} errors={fields} />
        <Field label="Justification" required error={fields.justification}>
          <textarea className="crm-textarea w-full" rows={3} value={justification} onChange={(e) => setJustification(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
};

export const FinalDecisionDialog: React.FC<{ appId: string; open: boolean; onClose: Done }> = ({ appId, open, onClose }) => {
  const [decision, setDecision] = useState<'approve' | 'reject' | 'request_evaluation' | ''>('');
  const [comments, setComments] = useState('');
  const { busy, error, fields, submit } = useSubmit();
  return (
    <Modal open={open} title="Final approval" onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label="Record decision" form="final-form" tone={decision === 'reject' ? 'danger' : 'primary'} />}>
      <form
        id="final-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await submit(() => hrApi.finalDecision(appId, { decision: decision as 'approve', comments }))) onClose();
        }}
      >
        <FormError message={error} />
        <Field label="Decision" required error={fields.decision}>
          <select className="crm-select w-full" value={decision} onChange={(e) => setDecision(e.target.value as typeof decision)}>
            <option value="">Choose…</option>
            <option value="approve">Approve selection</option>
            <option value="request_evaluation">Send back for more evaluation</option>
            <option value="reject">Reject</option>
          </select>
        </Field>
        <Field label="Comments" required error={fields.comments}>
          <textarea className="crm-textarea w-full" rows={3} value={comments} onChange={(e) => setComments(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
};

/** Shows who the job opening assigns, and lets the user go back to following it. */
const JobDefaultNote: React.FC<{ jobPersonId: string | null | undefined; selected: string; onUse: (id: string) => void; role: string }> = ({
  jobPersonId,
  selected,
  onUse,
  role,
}) => {
  const { personName } = useRecruitment();
  if (!jobPersonId) return <p className="text-[11px] text-slate-400">The job opening has no {role} set.</p>;
  return (
    <p className="text-[11px] text-slate-500">
      Job opening {role}: <span className="font-semibold text-slate-700">{personName(jobPersonId)}</span>.{' '}
      {selected === jobPersonId ? (
        'This candidate follows the job opening, so changes made there update this candidate.'
      ) : (
        <>
          Choosing someone else keeps this candidate's own {role} when the job changes.{' '}
          <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => onUse(jobPersonId)}>
            Use the job's {role}
          </button>
        </>
      )}
    </p>
  );
};

export const AssignRecruiterDialog: React.FC<{ appId: string; current: string | null; jobRecruiterId?: string | null; open: boolean; onClose: Done }> = ({
  appId,
  current,
  jobRecruiterId,
  open,
  onClose,
}) => {
  const [id, setId] = useState(current ?? jobRecruiterId ?? '');
  const { busy, error, fields, submit } = useSubmit();
  return (
    <Modal open={open} title="Assign recruiter" onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label="Assign" form="assign-form" />}>
      <form
        id="assign-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await submit(() => hrApi.action(appId, { action: 'assign_recruiter', recruiter_id: id }))) onClose();
        }}
      >
        <FormError message={error} />
        <Field label="Recruiter" required error={fields.recruiter_id}>
          <PersonSelect value={id} onChange={setId} aria-label="Recruiter" />
        </Field>
        <JobDefaultNote jobPersonId={jobRecruiterId} selected={id} onUse={setId} role="recruiter" />
      </form>
    </Modal>
  );
};

export const AssignHiringManagerDialog: React.FC<{ appId: string; current: string | null; jobHiringManagerId?: string | null; open: boolean; onClose: Done }> = ({
  appId,
  current,
  jobHiringManagerId,
  open,
  onClose,
}) => {
  const [id, setId] = useState(current ?? jobHiringManagerId ?? '');
  const { busy, error, fields, submit } = useSubmit();
  return (
    <Modal open={open} title="Assign hiring manager" onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label="Assign" form="assign-hm-form" />}>
      <form
        id="assign-hm-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await submit(() => hrApi.action(appId, { action: 'assign_hiring_manager', hiring_manager_id: id }))) onClose();
        }}
      >
        <FormError message={error} />
        <p className="text-xs text-slate-500">
          The hiring manager reviews the interview feedback and makes the hiring decision (recommend, hold or reject) before final approval. Must be a department team lead, an HR member or an admin — usually the lead of the team the person will join.
        </p>
        <Field label="Hiring manager" required error={fields.hiring_manager_id}>
          <PersonSelect value={id} onChange={setId} aria-label="Hiring manager" hiringPanelOnly />
        </Field>
        <JobDefaultNote jobPersonId={jobHiringManagerId} selected={id} onUse={setId} role="hiring manager" />
      </form>
    </Modal>
  );
};

// ---- offer -------------------------------------------------------------------------------

type OfferForm = Omit<OfferDetails, 'basic_salary' | 'probation_months'> & { basic_salary: number | ''; probation_months: number | '' };

export const OfferDialog: React.FC<{ appId: string; offerId?: string | null; initial?: Partial<OfferDetails> | null; open: boolean; onClose: Done }> = ({
  appId,
  offerId,
  initial,
  open,
  onClose,
}) => {
  const [form, setForm] = useState<OfferForm | null>(null);
  const { busy, error, fields, submit } = useSubmit();
  useEffect(() => {
    if (!open) return;
    if (initial) {
      setForm(initial as OfferForm);
      return;
    }
    hrApi
      .offerDefaults(appId)
      .then((d) => setForm({ allowances: [], benefits: '', ...d } as OfferForm))
      .catch(() => setForm({} as OfferForm));
  }, [open, appId, initial]);
  if (!open) return null;
  const set = <K extends keyof OfferForm>(k: K, v: OfferForm[K]) => setForm((f) => ({ ...(f as OfferForm), [k]: v }));
  const text = (k: keyof OfferForm, label: string, required = true, type = 'text', span = false) => (
    <Field label={label} required={required} error={fields[k as string]} className={span ? 'sm:col-span-2' : ''}>
      <input type={type} className="crm-input w-full" value={(form?.[k] as string | number | undefined) ?? ''} onChange={(e) => set(k, (type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value) as never)} />
    </Field>
  );
  return (
    <Modal open title={offerId ? 'Edit offer letter' : 'Prepare offer letter'} size="xl" onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label="Save draft" form="offer-form" disabled={!form} />}>
      {!form ? (
        <div className="h-40 crm-skeleton" />
      ) : (
        <form
          id="offer-form"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await submit(() => (offerId ? hrApi.updateOffer(offerId, form as unknown as Record<string, unknown>) : hrApi.createOffer(appId, form as unknown as Record<string, unknown>)));
            if (ok) onClose();
          }}
        >
          <div className="sm:col-span-2">
            <FormError message={error} />
          </div>
          {text('candidate_name', 'Candidate name')}
          {text('company_name', 'Company')}
          {text('position', 'Position')}
          {text('designation', 'Designation')}
          {text('department', 'Department')}
          {text('reporting_manager', 'Reporting manager')}
          <Field label="Employment type" required error={fields.employment_type}>
            <select className="crm-select w-full" value={form.employment_type ?? ''} onChange={(e) => set('employment_type', e.target.value as OfferDetails['employment_type'])}>
              <option value="">Choose…</option>
              {EMPLOYMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {EMPLOYMENT_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
          {text('joining_date', 'Joining date', true, 'date')}
          <div className="sm:col-span-2 rounded-lg border border-slate-200 p-3">
            <CompensationEditor
              value={{ currency: form.currency ?? 'NPR', basic_salary: Number(form.basic_salary) || 0, allowances: form.allowances ?? [], notes: null }}
              onChange={(c) => setForm({ ...form, currency: c.currency, basic_salary: c.basic_salary, allowances: c.allowances })}
              errors={fields}
            />
          </div>
          {text('working_schedule', 'Working schedule')}
          {text('probation_months', 'Probation (months)', true, 'number')}
          <Field label="Benefits" className="sm:col-span-2" error={fields.benefits}>
            <textarea className="crm-textarea w-full" rows={2} value={form.benefits ?? ''} onChange={(e) => set('benefits', e.target.value)} />
          </Field>
          <Field label="Terms and conditions" required className="sm:col-span-2" error={fields.terms}>
            <textarea className="crm-textarea w-full" rows={5} value={form.terms ?? ''} onChange={(e) => set('terms', e.target.value)} />
          </Field>
          {text('expiry_date', 'Offer expires on', true, 'date')}
          <div />
          {text('signatory_name', 'Authorized signatory')}
          {text('signatory_title', 'Signatory title')}
        </form>
      )}
    </Modal>
  );
};

export type OfferAction = 'approve' | 'return_to_draft' | 'withdraw' | 'record_response';

export const OfferActionDialog: React.FC<{ offerId: string | null; action: OfferAction | null; onClose: Done }> = ({ offerId, action, onClose }) => {
  const [comments, setComments] = useState('');
  const [response, setResponse] = useState<'accepted' | 'declined' | ''>('');
  const { busy, error, fields, submit } = useSubmit();
  useEffect(() => {
    setComments('');
    setResponse('');
  }, [action]);
  if (!offerId || !action) return null;
  const copy = {
    approve: { title: 'Approve offer', label: 'Comments (optional)', button: 'Approve' },
    return_to_draft: { title: 'Return offer to draft', label: 'What needs to change?', button: 'Return to draft' },
    withdraw: { title: 'Withdraw offer', label: 'Reason', button: 'Withdraw offer' },
    record_response: { title: 'Record candidate response', label: 'How was it received?', button: 'Record response' },
  }[action];
  return (
    <Modal open title={copy.title} onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label={copy.button} form="offer-action" tone={action === 'withdraw' ? 'danger' : 'primary'} />}>
      <form
        id="offer-action"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await submit(() => hrApi.offerWorkflow(offerId, { action, comments: comments || undefined, response: response || undefined }))) onClose();
        }}
      >
        <FormError message={error} />
        {action === 'record_response' && (
          <Field label="Response" required error={fields.response}>
            <select className="crm-select w-full" value={response} onChange={(e) => setResponse(e.target.value as typeof response)}>
              <option value="">Choose…</option>
              <option value="accepted">Accepted</option>
              <option value="declined">Declined</option>
            </select>
          </Field>
        )}
        <Field label={copy.label} required={action !== 'approve'} error={fields.comments}>
          <textarea className="crm-textarea w-full" rows={3} value={comments} onChange={(e) => setComments(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
};

// ---- candidate email ------------------------------------------------------------------------

export const CANDIDATE_EMAILS = [
  { key: 'application_shortlisted', label: 'Shortlisted notification' },
  { key: 'selection_notification', label: 'Selection notification' },
  { key: 'rejection', label: 'Rejection' },
] as const;

export const EmailDialog: React.FC<{ appId: string; templateKey: (typeof CANDIDATE_EMAILS)[number]['key'] | null; onClose: Done }> = ({ appId, templateKey, onClose }) => {
  const [templates, setTemplates] = useState<Array<EmailTemplate & { is_default: boolean }>>([]);
  const [templateId, setTemplateId] = useState('');
  const [preview, setPreview] = useState<{ subject: string; text: string; to: string; template_subject: string; template_body: string; missing: string[] } | null>(null);
  const [edit, setEdit] = useState<{ subject: string; body: string } | null>(null);
  const { busy, error, fields, submit } = useSubmit();
  const { showToast } = useToast();

  useEffect(() => {
    if (!templateKey) return;
    setEdit(null);
    setPreview(null);
    hrApi
      .templates()
      .then((all) => {
        const mine = all.filter((t) => t.key === templateKey && t.is_active);
        setTemplates(mine);
        setTemplateId(mine[0]?.id ?? '');
      })
      .catch(() => setTemplates([]));
  }, [templateKey]);

  useEffect(() => {
    if (!templateKey) return;
    let live = true;
    const t = window.setTimeout(() => {
      hrApi
        .previewEmail(appId, { template_key: templateKey, template_id: templateId || null, ...(edit ?? {}) })
        .then((p) => live && setPreview(p))
        .catch(() => undefined);
    }, edit ? 400 : 0);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [appId, templateKey, templateId, edit]);

  if (!templateKey) return null;
  const label = CANDIDATE_EMAILS.find((e) => e.key === templateKey)?.label ?? 'Email';
  return (
    <Modal open title={`Email candidate — ${label}`} size="lg" onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label="Send email" form="email-form" disabled={!preview} />}>
      <form
        id="email-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const msg = await submit(() => hrApi.sendEmail(appId, { template_key: templateKey, template_id: templateId || null, ...(edit ?? {}) }));
          if (msg) {
            showToast(msg.status === 'sent' ? 'Email sent' : msg.status === 'not_configured' ? 'Recorded — email delivery is not configured' : 'Email could not be sent', msg.status === 'sent' ? 'success' : 'error');
            onClose();
          }
        }}
      >
        <FormError message={error} />
        {templates.length > 1 && (
          <Field label="Template">
            <select className="crm-select w-full" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {preview && (
          <>
            <div className="text-xs text-slate-500">
              To: <span className="font-medium text-slate-800">{preview.to}</span>
            </div>
            {edit ? (
              <>
                <Field label="Subject" error={fields.subject}>
                  <input className="crm-input w-full" value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} />
                </Field>
                <Field label="Message" error={fields.body} hint="You can use the same {{variables}} as the template. Internal notes and reasons are not available here.">
                  <textarea className="crm-textarea w-full font-mono" rows={8} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
                </Field>
              </>
            ) : (
              <button type="button" className="crm-btn-ghost" onClick={() => setEdit({ subject: preview.template_subject, body: preview.template_body })}>
                Edit this message
              </button>
            )}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Preview</div>
              <div className="mt-1 text-xs font-semibold text-slate-800">{preview.subject}</div>
              <pre className="mt-2 whitespace-pre-wrap font-sans text-xs text-slate-700">{preview.text}</pre>
              {preview.missing.length > 0 && <p className="mt-2 text-[11px] text-amber-700">Missing values: {preview.missing.join(', ')}</p>}
            </div>
          </>
        )}
      </form>
    </Modal>
  );
};

export const ReviseOfferDialog: React.FC<{ appId: string; onClose: Done }> = ({ appId, onClose }) => {
  const [reason, setReason] = useState('');
  const { busy, error, fields, submit } = useSubmit();
  return (
    <Modal open title="Prepare a revised offer" onClose={onClose} busy={busy} footer={<Footer onCancel={onClose} busy={busy} label="Continue" form="revise-form" />}>
      <form
        id="revise-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await submit(() => hrApi.reviseOffer(appId, reason))) onClose();
        }}
      >
        <FormError message={error} />
        <p className="text-xs text-slate-500">The candidate goes back to “Selected” so a new offer can be prepared and approved.</p>
        <Field label="Reason" required error={fields.reason}>
          <textarea className="crm-textarea w-full" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
      </form>
    </Modal>
  );
};
