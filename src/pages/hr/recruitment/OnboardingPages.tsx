import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle, Eye, FilePdf, LockKey, Plus, UserPlus, XCircle } from '@phosphor-icons/react';
import {
  EMPLOYMENT_TYPES,
  EMPLOYMENT_TYPE_LABELS,
  hrApi,
  ONBOARDING_STATUS_LABELS,
  SENSITIVE_FIELDS,
  type OnboardingDefaults,
  type OnboardingDetail,
  type OnboardingStatus,
  type SensitiveField,
} from '@/lib/hrms/api';
import { HrClientError } from '@/lib/hrms/client';
import { useToast } from '@/context/ToastContext';
import { Badge, Empty, ErrorState, errorText, Field, fmtDate, fmtDateTime, FormError, KeyValue, Loading, Modal, PageHeader, PersonSelect, Section, useHrLoad, useSubmit } from './ui';

const TONE: Record<OnboardingStatus, 'neutral' | 'blue' | 'amber' | 'emerald' | 'rose'> = {
  invited: 'neutral',
  submitted: 'amber',
  changes_requested: 'amber',
  verified: 'blue',
  account_requested: 'blue',
  completed: 'emerald',
  cancelled: 'rose',
};
const WORKSPACES = ['admin', 'marketing', 'hr', 'sales', 'finance', 'support'] as const;
const SENSITIVE_LABEL: Record<SensitiveField, string> = {
  citizenship_no: 'Citizenship no.',
  citizenship_issue_district: 'Issue district',
  citizenship_issue_date: 'Issue date',
  pan_no: 'PAN',
  bank_name: 'Bank',
  bank_branch: 'Branch',
  bank_account_name: 'Account name',
  bank_account_no: 'Account no.',
};
const PERSONAL_LABEL: Record<string, string> = {
  date_of_birth: 'Date of birth',
  gender: 'Gender',
  marital_status: 'Marital status',
  permanent_address: 'Permanent address',
  current_address: 'Current address',
  personal_phone: 'Mobile',
  emergency_contact_name: 'Emergency contact',
  emergency_contact_relation: 'Relationship',
  emergency_contact_phone: 'Emergency phone',
};

export const OnboardingStatusBadge: React.FC<{ status: OnboardingStatus }> = ({ status }) => <Badge tone={TONE[status]}>{ONBOARDING_STATUS_LABELS[status]}</Badge>;

// ---- start ----------------------------------------------------------------------

export const StartOnboardingDialog: React.FC<{ appId: string; open: boolean; onClose: () => void }> = ({ appId, open, onClose }) => {
  const [form, setForm] = useState<(OnboardingDefaults & { send_invitation: boolean }) | null>(null);
  const { busy, error, fields, submit } = useSubmit();
  const { showToast } = useToast();
  useEffect(() => {
    if (open) hrApi.onboardingDefaults(appId).then((d) => setForm({ ...d, send_invitation: true })).catch(() => setForm(null));
  }, [open, appId]);
  if (!open) return null;
  const set = <K extends keyof NonNullable<typeof form>>(k: K, v: NonNullable<typeof form>[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
  return (
    <Modal
      open
      title="Start onboarding"
      size="lg"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button className="crm-btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="start-onb" className="crm-btn-primary" disabled={busy || !form}>
            Start onboarding
          </button>
        </>
      }
    >
      {!form ? (
        <div className="h-40 crm-skeleton" />
      ) : (
        <form
          id="start-onb"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await submit(() => hrApi.startOnboarding(appId, { ...form, manager_id: form.manager_id || null, requested_company_email: form.requested_company_email || null }));
            if (ok) {
              showToast(form.send_invitation ? 'Onboarding started — link emailed to the new hire' : 'Onboarding started');
              onClose();
            }
          }}
        >
          <div className="sm:col-span-2">
            <FormError message={error} />
            <p className="text-xs text-slate-500">The new hire gets a personal link to enter their details and upload documents. You review everything before their company account is requested.</p>
          </div>
          <Field label="Joining date" required error={fields.joining_date}>
            <input type="date" className="crm-input w-full" value={form.joining_date ?? ''} onChange={(e) => set('joining_date', e.target.value)} />
          </Field>
          <Field label="Job title" required error={fields.job_title}>
            <input className="crm-input w-full" value={form.job_title ?? ''} onChange={(e) => set('job_title', e.target.value)} />
          </Field>
          <Field label="Portal workspace" required error={fields.workspace_department_code} hint="Which part of the CRM their account opens.">
            <select className="crm-select w-full" value={form.workspace_department_code ?? ''} onChange={(e) => set('workspace_department_code', e.target.value)}>
              <option value="">Choose…</option>
              {WORKSPACES.map((w) => (
                <option key={w} value={w}>
                  {w[0].toUpperCase() + w.slice(1)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Employment type" error={fields.employment_type}>
            <select className="crm-select w-full" value={form.employment_type ?? ''} onChange={(e) => set('employment_type', e.target.value)}>
              {EMPLOYMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {EMPLOYMENT_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reporting manager" error={fields.manager_id}>
            <PersonSelect value={form.manager_id ?? ''} onChange={(v) => set('manager_id', v)} placeholder="None" />
          </Field>
          <Field label="Company email to create" hint="Optional suggestion for the administrator." error={fields.requested_company_email}>
            <input type="email" className="crm-input w-full" placeholder="name@digosolution.com" value={form.requested_company_email ?? ''} onChange={(e) => set('requested_company_email', e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-xs text-slate-700 sm:col-span-2">
            <input type="checkbox" checked={form.send_invitation} onChange={(e) => set('send_invitation', e.target.checked)} /> Email the onboarding link now
          </label>
        </form>
      )}
    </Modal>
  );
};

/** Onboarding block on the candidate profile. */
export const ApplicationOnboardingSection: React.FC<{ appId: string; canStart: boolean }> = ({ appId, canStart }) => {
  const { data, error, reload } = useHrLoad(() => hrApi.onboardingList({ application_id: appId }), [appId]);
  const [open, setOpen] = useState(false);
  const live = (data ?? []).find((o) => o.status !== 'cancelled');
  if (error) return <ErrorState message={error} onRetry={reload} />;
  return (
    <Section title="Onboarding">
      {live ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <span className="font-semibold text-slate-900">{live.onboarding_code}</span> <OnboardingStatusBadge status={live.status} />
            <div className="mt-0.5 text-[11px] text-slate-500">
              Joining {fmtDate(live.joining_date)} · documents verified {live.documents_verified} · tasks {live.tasks_done}/{live.tasks_total}
            </div>
          </div>
          <Link to={`/hr/recruitment/onboarding/${live.id}`} className="crm-btn-primary h-7 px-2.5 text-[11px]">
            Open onboarding
          </Link>
        </div>
      ) : canStart ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">The offer was accepted. Start onboarding to collect the new hire’s details and documents.</p>
          <button className="crm-btn-primary" onClick={() => setOpen(true)}>
            <UserPlus size={14} weight="bold" /> Start onboarding
          </button>
        </div>
      ) : (
        <p className="text-xs text-slate-500">No onboarding yet.</p>
      )}
      <StartOnboardingDialog appId={appId} open={open} onClose={() => setOpen(false)} />
    </Section>
  );
};

// ---- list -------------------------------------------------------------------------

export const OnboardingListPage: React.FC = () => {
  const [status, setStatus] = useState('');
  const { data, error, loading, reload } = useHrLoad(() => hrApi.onboardingList({ status: status || undefined }), [status], 'onboarding');
  return (
    <>
      <PageHeader title="Onboarding" subtitle="New hires between offer acceptance and their first day: details, documents, account and checklist." />
      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
          <select className="crm-select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
            <option value="">All</option>
            {Object.entries(ONBOARDING_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-500 tabular-nums">{data?.length ?? 0} new hires</span>
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : loading && !data ? (
          <Loading />
        ) : (data ?? []).length === 0 ? (
          <Empty icon={<UserPlus size={36} weight="duotone" className="mb-2 text-slate-300" />} title="No onboarding in progress" hint="Start onboarding from a candidate who has accepted their offer." />
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>New hire</th>
                  <th>Joining</th>
                  <th>Status</th>
                  <th>Documents</th>
                  <th>Checklist</th>
                </tr>
              </thead>
              <tbody>
                {data!.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <Link to={`/hr/recruitment/onboarding/${o.id}`} className="font-semibold text-slate-900 hover:text-blue-700">
                        {o.full_name}
                      </Link>
                      <div className="text-[11px] text-slate-500">
                        {o.onboarding_code} · {o.job_title}
                      </div>
                    </td>
                    <td className="text-[11px]">{fmtDate(o.joining_date)}</td>
                    <td>
                      <OnboardingStatusBadge status={o.status} />
                    </td>
                    <td className="text-[11px]">
                      {o.documents_verified} verified{o.documents_pending ? ` · ${o.documents_pending} to review` : ''}
                    </td>
                    <td className="text-[11px] tabular-nums">
                      {o.tasks_done}/{o.tasks_total}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
};

// ---- detail -------------------------------------------------------------------------

export const OnboardingDetailPage: React.FC = () => {
  const { id = '' } = useParams();
  const { data, error, loading, reload } = useHrLoad(() => hrApi.onboarding(id), [id]);
  if (error)
    return (
      <div className="crm-card">
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  if (loading && !data)
    return (
      <div className="crm-card">
        <Loading rows={6} />
      </div>
    );
  return data ? <Detail d={data} /> : null;
};

const Detail: React.FC<{ d: OnboardingDetail }> = ({ d }) => {
  const o = d.onboarding;
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<null | 'changes' | 'cancel' | 'reveal' | 'task'>(null);
  const [linkMessage, setLinkMessage] = useState<string | null>(null);
  const refusedRequest = d.email_request && ['rejected', 'cancelled'].includes(d.email_request.status) ? d.email_request : null;
  const [reject, setReject] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<SensitiveField, string | null> | null>(null);
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try {
      await fn();
      showToast(msg);
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const complete = async (linkExisting = false) => {
    setBusy(true);
    try {
      const res = await hrApi.onboardingAction(o.id, 'complete', linkExisting ? { link_existing: true } : {});
      setLinkMessage(null);
      showToast(res.status === 'completed' ? 'Hired — linked to the employee account' : 'Hired — company account requested');
    } catch (err) {
      if (err instanceof HrClientError && err.code === 'ACCOUNT_EXISTS') setLinkMessage(err.message);
      else showToast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const reviewing = ['invited', 'submitted', 'changes_requested'].includes(o.status);
  const current = d.documents.filter((x) => x.is_current);
  const history = d.documents.filter((x) => !x.is_current);
  const sensitiveValues = revealed ?? d.sensitive;

  return (
    <>
      <div>
        <Link to="/hr/recruitment/onboarding" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
          <ArrowLeft size={12} /> Onboarding
        </Link>
        <PageHeader
          title={o.full_name}
          subtitle={`${o.onboarding_code} · ${o.job_title ?? ''} · joining ${fmtDate(o.joining_date)}`}
          actions={
            <>
              <OnboardingStatusBadge status={o.status} />
              {['invited', 'changes_requested', 'submitted'].includes(o.status) && (
                <button className="crm-btn-secondary" disabled={busy} onClick={() => run(() => hrApi.onboardingAction(o.id, 'resend'), 'A new link was emailed')}>
                  Re-send link
                </button>
              )}
              {['submitted', 'invited'].includes(o.status) && (
                <button className="crm-btn-secondary" onClick={() => setDialog('changes')}>
                  Request changes
                </button>
              )}
              {o.status === 'submitted' && (
                <button className="crm-btn-primary" disabled={busy || d.missing_for_verification.length > 0} onClick={() => run(() => hrApi.onboardingAction(o.id, 'verify'), 'Onboarding verified')}>
                  <CheckCircle size={14} weight="bold" /> Mark verified
                </button>
              )}
              {(o.status === 'verified' || (o.status === 'account_requested' && refusedRequest)) && (
                <button className="crm-btn-primary" disabled={busy} onClick={() => void complete()}>
                  <UserPlus size={14} weight="bold" /> Complete & request account
                </button>
              )}
              {d.can.cancel && ['invited', 'submitted', 'changes_requested', 'verified'].includes(o.status) && (
                <button className="crm-btn-ghost text-rose-600" onClick={() => setDialog('cancel')}>
                  Cancel
                </button>
              )}
            </>
          }
        />
      </div>

      {o.status === 'submitted' && d.missing_for_verification.length > 0 && (
        <div className="crm-card border-amber-200 bg-amber-50/60 p-3 text-xs text-amber-900">Before verifying: {d.missing_for_verification.join('; ')}.</div>
      )}
      {refusedRequest && ['verified', 'account_requested'].includes(o.status) && (
        <div className="crm-card border-amber-200 bg-amber-50/60 p-3 text-xs text-amber-900">
          The administrator {refusedRequest.status} the company account request{refusedRequest.rejection_reason ? `: ${refusedRequest.rejection_reason}` : ''}. Correct the employment details if needed, then request the
          account again.
        </div>
      )}
      {linkMessage && (
        <Modal
          open
          title="This company email is already in use"
          onClose={() => setLinkMessage(null)}
          busy={busy}
          footer={
            <>
              <button className="crm-btn-secondary" onClick={() => setLinkMessage(null)} disabled={busy}>
                Go back
              </button>
              <button className="crm-btn-primary" onClick={() => void complete(true)} disabled={busy}>
                Same person — link account
              </button>
            </>
          }
        >
          <p className="text-xs text-slate-700">{linkMessage}</p>
        </Modal>
      )}
      {o.status === 'account_requested' && !refusedRequest && (
        <div className="crm-card border-blue-200 bg-blue-50/60 p-3 text-xs text-blue-900">
          Hired. The company account was requested from the administrator ({d.email_request?.status ?? 'pending'}). This record links to the new employee automatically once the
          account exists.{' '}
          <Link to="/admin/hr/email-requests" className="underline">
            Email requests
          </Link>
        </div>
      )}
      {o.status === 'completed' && <div className="crm-card border-emerald-200 bg-emerald-50/60 p-3 text-xs text-emerald-900">Completed — linked to employee account {d.people[o.profile_id ?? ''] ?? o.profile_id}.</div>}
      {o.changes_note && o.status === 'changes_requested' && <div className="crm-card p-3 text-xs text-slate-700">Changes requested: {o.changes_note}</div>}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <Section title="Documents">
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>File</th>
                    <th>Status</th>
                    <th className="text-right" />
                  </tr>
                </thead>
                <tbody>
                  {d.requirements
                    .filter((r) => r.is_active)
                    .map((r) => {
                      const doc = current.find((x) => x.doc_type === r.doc_type);
                      const locked = r.sensitive && !d.can.view_sensitive_documents;
                      return (
                        <tr key={r.id}>
                          <td>
                            <div className="font-medium text-slate-800">
                              {r.label} {r.sensitive && <LockKey size={11} className="inline text-amber-600" aria-label="Identity document" />}
                            </div>
                            <div className="text-[10px] text-slate-400">{r.required ? 'Required' : 'Optional'}</div>
                          </td>
                          <td className="text-[11px]">{doc ? `${doc.file_name} · ${fmtDateTime(doc.uploaded_at)}` : '—'}</td>
                          <td>
                            {doc ? (
                              <>
                                <Badge tone={doc.status === 'verified' ? 'emerald' : doc.status === 'rejected' ? 'rose' : 'amber'}>{doc.status}</Badge>
                                {doc.review_note && <div className="text-[10px] text-slate-500">{doc.review_note}</div>}
                              </>
                            ) : (
                              <Badge>missing</Badge>
                            )}
                          </td>
                          <td className="text-right">
                            {doc && (
                              <div className="flex justify-end gap-1">
                                <button
                                  className="crm-icon-btn"
                                  title={locked ? 'Only HR administrators can open identity documents' : 'Open'}
                                  disabled={busy || locked}
                                  onClick={() =>
                                    run(async () => {
                                      const l = await hrApi.onboardingDocumentLink(doc.id);
                                      window.open(l.url, '_blank', 'noopener,noreferrer');
                                    }, 'Document opened (link valid 5 minutes)')
                                  }
                                >
                                  <FilePdf size={15} />
                                </button>
                                {reviewing && doc.status !== 'verified' && !locked && (
                                  <button className="crm-icon-btn text-emerald-600" title="Verify" disabled={busy} onClick={() => run(() => hrApi.reviewOnboardingDocument(doc.id, { decision: 'verified' }), 'Document verified')}>
                                    <CheckCircle size={15} />
                                  </button>
                                )}
                                {reviewing && doc.status !== 'rejected' && !locked && (
                                  <button className="crm-icon-btn text-rose-600" title="Reject" onClick={() => setReject(doc.id)}>
                                    <XCircle size={15} />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
            {history.length > 0 && <p className="mt-2 text-[11px] text-slate-400">{history.length} earlier upload(s) kept for the record.</p>}
          </Section>

          <Section title="Personal details">
            {o.personal ? (
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {Object.entries(PERSONAL_LABEL).map(([k, label]) => (
                  <KeyValue key={k} label={label}>
                    {(o.personal as unknown as Record<string, string | null>)[k]?.replace(/_/g, ' ')}
                  </KeyValue>
                ))}
              </dl>
            ) : (
              <p className="text-xs text-slate-500">Not provided yet.</p>
            )}
          </Section>

          <Section
            title="Identity and bank details"
            actions={
              d.can.reveal_sensitive && d.sensitive_provided && !revealed ? (
                <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" onClick={() => setDialog('reveal')}>
                  <Eye size={13} /> Reveal
                </button>
              ) : revealed ? (
                <button className="crm-btn-ghost h-7 px-2.5 text-[11px]" onClick={() => setRevealed(null)}>
                  Hide
                </button>
              ) : null
            }
          >
            {!d.sensitive_provided ? (
              <p className="text-xs text-slate-500">Not provided yet.</p>
            ) : (
              <>
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {SENSITIVE_FIELDS.map((k) => (
                    <KeyValue key={k} label={SENSITIVE_LABEL[k]}>
                      <span className="font-mono">{sensitiveValues[k]}</span>
                    </KeyValue>
                  ))}
                </dl>
                <p className="mt-2 text-[11px] text-slate-400">
                  <LockKey size={11} className="inline" /> Masked. {d.can.reveal_sensitive ? 'Revealing requires a reason and is logged.' : 'Only HR administrators can reveal these details.'}
                </p>
              </>
            )}
          </Section>
        </div>

        <div className="space-y-5">
          <AssignmentCard d={d} />
          <Section
            title="Checklist"
            actions={
              o.status !== 'cancelled' && (
                <button className="crm-btn-ghost h-7 px-2 text-[11px]" onClick={() => setDialog('task')}>
                  <Plus size={12} /> Add
                </button>
              )
            }
          >
            <ul className="space-y-1.5">
              {o.tasks.map((t) => (
                <li key={t.id} className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={t.done}
                    disabled={busy || o.status === 'cancelled'}
                    aria-label={t.label}
                    onChange={(e) => run(() => hrApi.onboardingAction(o.id, 'tasks', { task_id: t.id, done: e.target.checked }), e.target.checked ? 'Done' : 'Reopened')}
                  />
                  <span className={t.done ? 'text-slate-400 line-through' : 'text-slate-800'}>{t.label}</span>
                  {t.done && t.done_by && <span className="ml-auto text-[10px] text-slate-400">{d.people[t.done_by] ?? ''}</span>}
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Links">
            <Link to={`/hr/recruitment/applications/${d.application.id}`} className="text-xs text-blue-700 hover:underline">
              Candidate profile ({d.application.application_code})
            </Link>
          </Section>
        </div>
      </div>

      {dialog === 'changes' && (
        <TextDialog
          title="Request changes from the new hire"
          label="Message for the new hire"
          hint="Emailed with a fresh link, together with the list of missing or rejected items."
          button="Send request"
          onClose={() => setDialog(null)}
          onSubmit={(note) => hrApi.onboardingAction(o.id, 'request-changes', { note })}
        />
      )}
      {dialog === 'cancel' && (
        <TextDialog title="Cancel onboarding" label="Reason" button="Cancel onboarding" danger onClose={() => setDialog(null)} onSubmit={(reason) => hrApi.onboardingAction(o.id, 'cancel', { reason })} />
      )}
      {dialog === 'task' && (
        <TextDialog title="Add checklist item" label="Item" button="Add" onClose={() => setDialog(null)} onSubmit={(label) => hrApi.onboardingAction(o.id, 'tasks', { task_id: 'new', label })} />
      )}
      {dialog === 'reveal' && (
        <TextDialog
          title="Reveal identity and bank details"
          label="Why do you need these details?"
          hint="Your name, the time and this reason are recorded."
          button="Reveal"
          onClose={() => setDialog(null)}
          onSubmit={async (purpose) => setRevealed(await hrApi.revealSensitive(o.id, purpose))}
        />
      )}
      {reject && (
        <TextDialog
          title="Reject document"
          label="What is wrong? (shown to the new hire)"
          button="Reject"
          danger
          onClose={() => setReject(null)}
          onSubmit={(note) => hrApi.reviewOnboardingDocument(reject, { decision: 'rejected', note })}
        />
      )}
    </>
  );
};

const AssignmentCard: React.FC<{ d: OnboardingDetail }> = ({ d }) => {
  const o = d.onboarding;
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState({ joining_date: o.joining_date ?? '', job_title: o.job_title ?? '', workspace_department_code: o.workspace_department_code ?? '', manager_id: o.manager_id ?? '', requested_company_email: o.requested_company_email ?? '' });
  const { busy, error, fields, submit } = useSubmit();
  const editable = !['completed', 'cancelled'].includes(o.status) && (o.status !== 'account_requested' || ['rejected', 'cancelled'].includes(d.email_request?.status ?? ''));
  return (
    <Section
      title="Employment"
      actions={
        editable && !edit ? (
          <button className="crm-btn-ghost h-7 px-2 text-[11px]" onClick={() => setEdit(true)}>
            Edit
          </button>
        ) : null
      }
    >
      {edit ? (
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await submit(() => hrApi.updateOnboarding(o.id, { ...form, manager_id: form.manager_id || null, requested_company_email: form.requested_company_email || null, version: o.version }));
            if (ok) setEdit(false);
          }}
        >
          <FormError message={error} />
          <Field label="Joining date" error={fields.joining_date}>
            <input type="date" className="crm-input w-full" value={form.joining_date} onChange={(e) => setForm({ ...form, joining_date: e.target.value })} />
          </Field>
          <Field label="Job title" error={fields.job_title}>
            <input className="crm-input w-full" value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} />
          </Field>
          <Field label="Portal workspace" error={fields.workspace_department_code}>
            <select className="crm-select w-full" value={form.workspace_department_code} onChange={(e) => setForm({ ...form, workspace_department_code: e.target.value })}>
              {WORKSPACES.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reporting manager" error={fields.manager_id}>
            <PersonSelect value={form.manager_id} onChange={(v) => setForm({ ...form, manager_id: v })} placeholder="None" />
          </Field>
          <Field label="Company email to create" error={fields.requested_company_email}>
            <input type="email" className="crm-input w-full" value={form.requested_company_email} onChange={(e) => setForm({ ...form, requested_company_email: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="crm-btn-secondary" onClick={() => setEdit(false)} disabled={busy}>
              Cancel
            </button>
            <button className="crm-btn-primary" disabled={busy}>
              Save
            </button>
          </div>
        </form>
      ) : (
        <dl className="grid grid-cols-2 gap-3">
          <KeyValue label="Joining">{fmtDate(o.joining_date)}</KeyValue>
          <KeyValue label="Workspace">{o.workspace_department_code}</KeyValue>
          <KeyValue label="Job title">{o.job_title}</KeyValue>
          <KeyValue label="Type">{o.employment_type ? EMPLOYMENT_TYPE_LABELS[o.employment_type] : '—'}</KeyValue>
          <KeyValue label="Manager">{o.manager_id ? d.people[o.manager_id] : '—'}</KeyValue>
          <KeyValue label="Company email">{o.requested_company_email}</KeyValue>
          <KeyValue label="Personal email">{o.personal_email}</KeyValue>
          <KeyValue label="Submitted">{fmtDateTime(o.submitted_at)}</KeyValue>
        </dl>
      )}
    </Section>
  );
};

const TextDialog: React.FC<{
  title: string;
  label: string;
  hint?: string;
  button: string;
  danger?: boolean;
  onClose: () => void;
  onSubmit: (text: string) => Promise<unknown>;
}> = ({ title, label, hint, button, danger, onClose, onSubmit }) => {
  const [text, setText] = useState('');
  const { busy, error, fields, submit } = useSubmit();
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button className="crm-btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="text-dialog" className={danger ? 'crm-btn-danger' : 'crm-btn-primary'} disabled={busy || !text.trim()}>
            {button}
          </button>
        </>
      }
    >
      <form
        id="text-dialog"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await submit(async () => {
            await onSubmit(text.trim());
            return true;
          });
          if (res) onClose();
        }}
      >
        <FormError message={error} />
        <Field label={label} hint={hint} error={fields.note ?? fields.reason ?? fields.purpose ?? fields.label}>
          <textarea className="crm-textarea w-full" rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        </Field>
      </form>
    </Modal>
  );
};
