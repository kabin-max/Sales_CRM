import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarPlus,
  ChatText,
  CheckCircle,
  EnvelopeSimple,
  FilePdf,
  Gavel,
  LinkSimple,
  PaperPlaneTilt,
  Pause,
  Play,
  UserSwitch,
  XCircle,
} from '@phosphor-icons/react';
import {
  base64ToBlobUrl,
  EVALUATION_CRITERIA,
  hrApi,
  STATUS_LABELS,
  type ApplicationDetail,
  type Interview,
  type Offer,
} from '@/lib/hrms/api';
import { useToast } from '@/context/ToastContext';
import {
  AssignRecruiterDialog,
  CancelInterviewDialog,
  CANDIDATE_EMAILS,
  CompleteInterviewDialog,
  EmailDialog,
  EvaluationDialog,
  FinalDecisionDialog,
  HmDecisionDialog,
  InterviewDialog,
  OfferActionDialog,
  OfferDialog,
  ReasonDialog,
  ReviseOfferDialog,
  ScreeningDialog,
  SubmitApprovalDialog,
  type OfferAction,
  type ReasonAction,
} from './dialogs';
import { ApplicationOnboardingSection } from './OnboardingPages';
import { Badge, Empty, ErrorState, errorText, fmtDate, fmtDateTime, fmtMoney, fmtTime, KeyValue, Loading, nepalToday, Section, StatusBadge, useHrLoad, useRecruitment } from './ui';

type OfferView = Omit<Offer, 'response_token_hash'>;

const OFFER_TONE: Record<string, 'neutral' | 'blue' | 'amber' | 'emerald' | 'rose'> = {
  draft: 'neutral',
  pending_approval: 'amber',
  approved: 'blue',
  sent: 'blue',
  accepted: 'emerald',
  declined: 'rose',
  expired: 'rose',
  withdrawn: 'neutral',
};

export const ApplicationDetailPage: React.FC = () => {
  const { id = '' } = useParams();
  const { data, error, loading, reload } = useHrLoad(() => hrApi.application(id), [id]);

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
  if (!data) return null;
  return <Profile detail={data} />;
};

const Profile: React.FC<{ detail: ApplicationDetail }> = ({ detail }) => {
  const { me } = useRecruitment();
  const { showToast } = useToast();
  const app = detail.application;
  const appId = app.id!;
  const can = (a: string) => detail.actions.includes(a as never);
  const name = (pid: string | null | undefined) => (pid ? detail.people[pid] ?? 'Unknown' : '—');
  const isInterviewerView = detail.access === 'interviewer';

  const [reason, setReason] = useState<ReasonAction | null>(null);
  const [dialog, setDialog] = useState<null | 'screen' | 'schedule' | 'hm' | 'submit' | 'final' | 'assign' | 'offer' | 'revise'>(null);
  const [reschedule, setReschedule] = useState<Interview | null>(null);
  const [cancelIv, setCancelIv] = useState<Interview | null>(null);
  const [completeIv, setCompleteIv] = useState<Interview | null>(null);
  const [evaluate, setEvaluate] = useState<Interview | null>(null);
  const [editOffer, setEditOffer] = useState<OfferView | null>(null);
  const [offerAction, setOfferAction] = useState<{ id: string; action: OfferAction } | null>(null);
  const [email, setEmail] = useState<(typeof CANDIDATE_EMAILS)[number]['key'] | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await fn();
      showToast(success);
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const openCv = () =>
    run(async () => {
      const link = await hrApi.cvLink(appId);
      window.open(link.url, '_blank', 'noopener,noreferrer');
    }, 'CV opened in a new tab (link valid for 5 minutes)');

  const openOfferPdf = (offer: OfferView) =>
    run(async () => {
      if (offer.pdf_path) {
        const doc = await hrApi.offerDocument(offer.id, 'offer');
        window.open(doc.url, '_blank', 'noopener,noreferrer');
      } else {
        const p = await hrApi.offerPreview(offer.id);
        window.open(base64ToBlobUrl(p.data), '_blank', 'noopener,noreferrer');
      }
    }, 'Offer letter opened');

  const answers = Object.entries(app.answers ?? {});
  const questions = new Map((detail.job?.questions ?? []).map((q) => [q.id, q.label]));
  const liveOffer = detail.offers.find((o) => !['withdrawn', 'expired', 'declined'].includes(o.status));

  return (
    <>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <Link to={isInterviewerView ? '/hr/recruitment/interviews' : '/hr/recruitment/applications'} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
            <ArrowLeft size={12} /> Back
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h2 className="font-display text-lg font-bold text-slate-900">{app.full_name}</h2>
            {app.pipeline_status && <StatusBadge status={app.pipeline_status} />}
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {app.application_code} · {detail.job?.title ?? 'Position'}
            {detail.job?.job_code ? ` (${detail.job.job_code})` : ''} · applied {fmtDate(app.created_at)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('start_screening') && (
            <button className="crm-btn-primary" disabled={busy} onClick={() => run(() => hrApi.action(appId, { action: 'start_screening', version: app.version }), 'Moved to HR screening')}>
              <Play size={13} weight="bold" /> Start screening
            </button>
          )}
          {can('screen') && (
            <button className="crm-btn-secondary" onClick={() => setDialog('screen')}>
              <CheckCircle size={13} weight="bold" /> {app.screening ? 'Update screening' : 'Record screening'}
            </button>
          )}
          {can('shortlist') && (
            <button className="crm-btn-primary" onClick={() => setReason('shortlist')}>
              Shortlist
            </button>
          )}
          {can('schedule_interview') && (
            <button className="crm-btn-primary" onClick={() => setDialog('schedule')}>
              <CalendarPlus size={13} weight="bold" /> Schedule interview
            </button>
          )}
          {can('hm_decision') && (
            <button className="crm-btn-primary" onClick={() => setDialog('hm')}>
              <Gavel size={13} weight="bold" /> Hiring decision
            </button>
          )}
          {can('submit_for_approval') && (
            <button className="crm-btn-primary" onClick={() => setDialog('submit')}>
              <PaperPlaneTilt size={13} weight="bold" /> Send for final approval
            </button>
          )}
          {can('final_decision') && (
            <button className="crm-btn-primary" onClick={() => setDialog('final')}>
              <Gavel size={13} weight="bold" /> Final decision
            </button>
          )}
          {can('create_offer') && (
            <button className="crm-btn-primary" onClick={() => setDialog('offer')}>
              <FilePdf size={13} weight="bold" /> Prepare offer
            </button>
          )}
          {can('resume') && (
            <button className="crm-btn-secondary" onClick={() => setReason('resume')}>
              <Play size={13} weight="bold" /> Resume
            </button>
          )}
          {can('hold') && (
            <button className="crm-btn-secondary" onClick={() => setReason('hold')}>
              <Pause size={13} weight="bold" /> Hold
            </button>
          )}
          {can('reject') && (
            <button className="crm-btn-danger" onClick={() => setReason('reject')}>
              <XCircle size={13} weight="bold" /> Reject
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          {/* Candidate */}
          <Section
            title="Candidate"
            actions={
              !isInterviewerView && (
                <>
                  {(app.cv_path || app.cv_url) && (
                    <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" onClick={openCv} disabled={busy}>
                      <FilePdf size={13} weight="bold" className="text-blue-600" /> View CV
                    </button>
                  )}
                </>
              )
            }
          >
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <KeyValue label="Email">{app.email}</KeyValue>
              <KeyValue label="Phone">{app.phone}</KeyValue>
              <KeyValue label="Address">{app.address}</KeyValue>
              <KeyValue label="Education">{app.education}</KeyValue>
              <KeyValue label="Experience">{app.experience}</KeyValue>
              <KeyValue label="Source">{app.source === 'website' ? 'Careers page' : app.source}</KeyValue>
              <KeyValue label="Skills">
                {(app.skills ?? []).length ? (
                  <span className="flex flex-wrap gap-1">
                    {app.skills!.map((s) => (
                      <Badge key={s}>{s}</Badge>
                    ))}
                  </span>
                ) : null}
              </KeyValue>
              <KeyValue label="LinkedIn">
                {app.linkedin_url ? (
                  <a href={app.linkedin_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-700 hover:underline">
                    <LinkSimple size={12} /> Profile
                  </a>
                ) : null}
              </KeyValue>
              <KeyValue label="Portfolio">
                {app.portfolio_url ? (
                  <a href={app.portfolio_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-700 hover:underline">
                    <LinkSimple size={12} /> Open
                  </a>
                ) : null}
              </KeyValue>
            </dl>
            {app.cover_letter && (
              <div className="mt-4">
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Cover letter</div>
                <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700">{app.cover_letter}</p>
              </div>
            )}
            {answers.length > 0 && (
              <div className="mt-4 space-y-2">
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Application questions</div>
                {answers.map(([qid, answer]) => (
                  <div key={qid} className="text-xs">
                    <div className="font-medium text-slate-700">{questions.get(qid) ?? 'Question'}</div>
                    <div className="text-slate-600">{answer}</div>
                  </div>
                ))}
              </div>
            )}
            {detail.other_applications.length > 0 && (
              <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs">
                <div className="font-medium text-slate-700">Other applications by this candidate</div>
                <ul className="mt-1 space-y-1">
                  {detail.other_applications.map((o) => (
                    <li key={o.id}>
                      <Link to={`/hr/recruitment/applications/${o.id}`} className="text-blue-700 hover:underline">
                        {o.job_title}
                      </Link>{' '}
                      — {STATUS_LABELS[o.pipeline_status]} ({fmtDate(o.created_at)})
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Section>

          {/* Screening (HR only) */}
          {app.screening && !isInterviewerView && (
            <Section title="HR screening">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={app.screening.decision === 'suitable' ? 'emerald' : 'rose'}>{app.screening.decision === 'suitable' ? 'Suitable' : 'Not suitable'}</Badge>
                <span className="text-slate-500">
                  by {app.screening.by_name}, {fmtDateTime(app.screening.at)}
                </span>
              </div>
              {Object.keys(app.screening.criteria).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {Object.entries(app.screening.criteria).map(([k, v]) => (
                    <Badge key={k} tone={v === 'meets' ? 'emerald' : v === 'partial' ? 'amber' : 'rose'}>
                      {k.replace(/_/g, ' ')}: {v === 'not_met' ? 'not met' : v}
                    </Badge>
                  ))}
                </div>
              )}
              <p className="mt-2 whitespace-pre-wrap text-xs text-slate-700">{app.screening.notes}</p>
            </Section>
          )}

          {/* Interviews & evaluations */}
          <Section title="Interviews">
            {detail.interviews.length === 0 ? (
              <p className="text-xs text-slate-500">No interviews yet.</p>
            ) : (
              <div className="space-y-4">
                {detail.interviews.map((iv) => {
                  const evals = detail.evaluations.filter((e) => e.interview_id === iv.id);
                  const mine = me.profile_id ? iv.interviewer_ids.includes(me.profile_id) : false;
                  const evaluatedByMe = evals.some((e) => e.interviewer_id === me.profile_id);
                  const open = iv.status === 'scheduled';
                  return (
                    <div key={iv.id} className="rounded-lg border border-slate-200 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            Round {iv.round_no}: {iv.round_name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {fmtDate(iv.date)}, {fmtTime(iv.start_time)} – {fmtTime(iv.end_time)} · {iv.mode === 'online' ? 'Online' : iv.location}
                          </div>
                          <div className="text-[11px] text-slate-500">Interviewers: {iv.interviewer_ids.map(name).join(', ')}</div>
                          {iv.mode === 'online' && iv.meeting_url && (
                            <a href={iv.meeting_url} target="_blank" rel="noopener noreferrer" className="text-[11px] text-blue-700 hover:underline">
                              {iv.meeting_url}
                            </a>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={iv.status === 'completed' ? 'emerald' : iv.status === 'cancelled' || iv.status === 'no_show' ? 'rose' : 'blue'}>
                            {iv.status.replace('_', ' ')}
                          </Badge>
                          {mine && !evaluatedByMe && (iv.status === 'completed' || (open && iv.date <= nepalToday())) && (
                            <button className="crm-btn-primary h-7 px-2.5 text-[11px]" onClick={() => setEvaluate(iv)}>
                              Evaluate
                            </button>
                          )}
                          {me.can.manage_recruitment && open && (
                            <>
                              <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" onClick={() => setCompleteIv(iv)}>
                                Record outcome
                              </button>
                              <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" onClick={() => setReschedule(iv)}>
                                Reschedule
                              </button>
                              <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" disabled={busy} onClick={() => run(() => hrApi.remind(iv.id), 'Reminder sent')}>
                                Remind
                              </button>
                              <button className="crm-btn-ghost h-7 px-2.5 text-[11px] text-rose-600" onClick={() => setCancelIv(iv)}>
                                Cancel
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      {iv.cancel_reason && !isInterviewerView && <p className="mt-1 text-[11px] text-slate-500">Cancelled: {iv.cancel_reason}</p>}
                      {evals.length > 0 && (
                        <div className="mt-3 space-y-2">
                          {evals.map((ev) => (
                            <div key={ev.id} className="rounded-md bg-slate-50 p-2.5 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-slate-800">{ev.interviewer_name}</span>
                                <span className="flex items-center gap-2">
                                  <Badge tone={ev.recommendation === 'select' ? 'emerald' : ev.recommendation === 'reject' ? 'rose' : 'amber'}>
                                    {ev.recommendation === 'select' ? 'Recommends selection' : ev.recommendation === 'reject' ? 'Recommends rejection' : 'Further evaluation'}
                                  </Badge>
                                  <span className="font-semibold tabular-nums text-slate-900">{ev.overall_score.toFixed(2)} / 5</span>
                                </span>
                              </div>
                              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                                {EVALUATION_CRITERIA[ev.form].map((c) => (
                                  <span key={c.key}>
                                    {c.label}: <b className="text-slate-700">{ev.scores[c.key]}</b>
                                  </span>
                                ))}
                              </div>
                              <p className="mt-1.5 whitespace-pre-wrap text-slate-700">{ev.feedback}</p>
                              <p className="mt-1 text-slate-600">
                                <b>Strengths:</b> {ev.strengths}
                              </p>
                              <p className="text-slate-600">
                                <b>Weaknesses:</b> {ev.weaknesses}
                              </p>
                              {ev.salary_expectation && (
                                <p className="text-slate-600">
                                  <b>Salary expectation:</b> {ev.salary_expectation}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Section>

          {/* Decisions */}
          {detail.decisions.length > 0 && (
            <Section title="Recommendations and approvals">
              <ol className="space-y-2">
                {detail.decisions.map((d) => (
                  <li key={d.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800">
                        {d.stage === 'hiring_manager' ? 'Hiring manager' : d.stage === 'final_approval' ? 'Final approval' : 'Submitted for approval'} — {d.decided_by_name}
                      </span>
                      <span className="text-[11px] text-slate-500">{fmtDateTime(d.created_at)}</span>
                    </div>
                    <div className="mt-1">
                      <Badge tone={/approve|select|submitted/.test(d.decision) ? 'emerald' : /reject/.test(d.decision) ? 'rose' : 'amber'}>{d.decision.replace(/_/g, ' ')}</Badge>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-slate-700">{d.justification}</p>
                    {d.proposed_compensation && (
                      <p className="mt-1 text-slate-600">
                        Proposed: {fmtMoney(d.proposed_compensation.basic_salary, d.proposed_compensation.currency)} basic
                        {d.proposed_compensation.allowances.length > 0 &&
                          ` + ${d.proposed_compensation.allowances.map((a) => `${a.name} ${a.amount.toLocaleString('en-IN')}`).join(', ')}`}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            </Section>
          )}

          {/* Offers */}
          {(detail.offers.length > 0 || can('create_offer')) && (
            <Section title="Offer letter">
              {detail.offers.length === 0 ? (
                <p className="text-xs text-slate-500">No offer prepared yet.</p>
              ) : (
                <div className="space-y-3">
                  {detail.offers.map((o) => (
                    <div key={o.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">{o.offer_code}</span>
                          <Badge tone={OFFER_TONE[o.status]}>{o.status.replace('_', ' ')}</Badge>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" disabled={busy} onClick={() => openOfferPdf(o)}>
                            <FilePdf size={13} /> {o.pdf_path ? 'Sent letter' : 'Preview PDF'}
                          </button>
                          {me.can.manage_recruitment && o.status === 'draft' && (
                            <>
                              <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" onClick={() => setEditOffer(o)}>
                                Edit
                              </button>
                              <button className="crm-btn-primary h-7 px-2.5 text-[11px]" disabled={busy} onClick={() => run(() => hrApi.offerWorkflow(o.id, { action: 'submit' }), 'Offer submitted')}>
                                Submit for approval
                              </button>
                            </>
                          )}
                          {me.can.final_approve && o.status === 'pending_approval' && (
                            <button className="crm-btn-primary h-7 px-2.5 text-[11px]" onClick={() => setOfferAction({ id: o.id, action: 'approve' })}>
                              Approve
                            </button>
                          )}
                          {(o.status === 'pending_approval' || (o.status === 'approved' && me.can.manage_recruitment)) && (me.can.manage_recruitment || me.can.final_approve) && (
                            <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" onClick={() => setOfferAction({ id: o.id, action: 'return_to_draft' })}>
                              Return to draft
                            </button>
                          )}
                          {me.can.manage_recruitment && o.status === 'approved' && (
                            <button className="crm-btn-primary h-7 px-2.5 text-[11px]" disabled={busy} onClick={() => run(() => hrApi.offerWorkflow(o.id, { action: 'send' }), 'Offer sent to the candidate')}>
                              <EnvelopeSimple size={13} /> Send to candidate
                            </button>
                          )}
                          {me.can.manage_recruitment && o.status === 'sent' && (
                            <>
                              <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" onClick={() => setOfferAction({ id: o.id, action: 'record_response' })}>
                                Record response
                              </button>
                              <label className="crm-btn-secondary h-7 cursor-pointer px-2.5 text-[11px]">
                                Upload signed copy
                                <input
                                  type="file"
                                  accept="application/pdf,image/jpeg,image/png"
                                  className="sr-only"
                                  onChange={async (e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!file) return;
                                    const { fileToUpload } = await import('@/lib/hrms/client');
                                    await run(async () => hrApi.uploadSignedOffer(o.id, await fileToUpload(file)), 'Signed copy uploaded');
                                  }}
                                />
                              </label>
                            </>
                          )}
                          {o.signed_document_path && (
                            <button
                              className="crm-btn-secondary h-7 px-2.5 text-[11px]"
                              disabled={busy}
                              onClick={() =>
                                run(async () => {
                                  const d = await hrApi.offerDocument(o.id, 'signed');
                                  window.open(d.url, '_blank', 'noopener,noreferrer');
                                }, 'Signed copy opened')
                              }
                            >
                              Signed copy
                            </button>
                          )}
                          {me.can.administer_hr && ['draft', 'pending_approval', 'approved'].includes(o.status) && (
                            <button className="crm-btn-ghost h-7 px-2.5 text-[11px] text-rose-600" onClick={() => setOfferAction({ id: o.id, action: 'withdraw' })}>
                              Withdraw
                            </button>
                          )}
                        </div>
                      </div>
                      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <KeyValue label="Basic salary">{fmtMoney(o.details.basic_salary, o.details.currency)}</KeyValue>
                        <KeyValue label="Joining date">{fmtDate(o.details.joining_date)}</KeyValue>
                        <KeyValue label="Expires">{fmtDate(o.details.expiry_date)}</KeyValue>
                        <KeyValue label="Approved by">{o.approved_by_name}</KeyValue>
                        {o.sent_at && <KeyValue label="Sent">{fmtDateTime(o.sent_at)}</KeyValue>}
                        {o.responded_at && <KeyValue label="Responded">{fmtDateTime(o.responded_at)}</KeyValue>}
                        {o.response_note && <KeyValue label="Response note">{o.response_note}</KeyValue>}
                      </dl>
                    </div>
                  ))}
                </div>
              )}
              {app.pipeline_status === 'offer_declined' && me.can.administer_hr && !liveOffer && (
                <button
                  className="crm-btn-secondary mt-3"
                  disabled={busy}
                  onClick={() => setDialog('revise')}
                >
                  Prepare a revised offer
                </button>
              )}
              {app.pipeline_status === 'offer_accepted' && (
                <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-800">Offer accepted. Next: onboarding (below) — the candidate becomes an employee when onboarding is completed.</p>
              )}
            </Section>
          )}

          {me.can.manage_recruitment && (app.pipeline_status === 'offer_accepted' || app.pipeline_status === 'hired') && (
            <ApplicationOnboardingSection appId={appId} canStart={app.pipeline_status === 'offer_accepted'} />
          )}

          {/* Emails */}
          {!isInterviewerView && (
            <Section
              title="Emails"
              actions={
                me.can.manage_recruitment && (
                  <select
                    className="crm-select h-7 text-[11px]"
                    value=""
                    aria-label="Send an email"
                    onChange={(e) => e.target.value && setEmail(e.target.value as (typeof CANDIDATE_EMAILS)[number]['key'])}
                  >
                    <option value="">Send email…</option>
                    {CANDIDATE_EMAILS.filter((m) =>
                      m.key === 'rejection'
                        ? app.pipeline_status === 'rejected'
                        : m.key === 'selection_notification'
                          ? ['selected', 'offer_sent', 'offer_accepted'].includes(app.pipeline_status ?? '')
                          : app.pipeline_status !== 'rejected',
                    ).map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                )
              }
            >
              {detail.emails.length === 0 ? (
                <p className="text-xs text-slate-500">No emails yet.</p>
              ) : (
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Subject</th>
                      <th>To</th>
                      <th>Status</th>
                      <th>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.emails.map((m) => (
                      <tr key={m.id}>
                        <td className="max-w-xs truncate" title={m.subject}>
                          {m.subject}
                        </td>
                        <td className="text-[11px]">{m.to_email}</td>
                        <td>
                          <Badge tone={m.status === 'sent' ? 'emerald' : m.status === 'failed' ? 'rose' : 'amber'}>{m.status.replace('_', ' ')}</Badge>
                        </td>
                        <td className="text-[11px] text-slate-500">{fmtDateTime(m.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>
          )}
        </div>

        {/* Right column */}
        <div className="space-y-5">
          {!isInterviewerView && (
            <Section
              title="Ownership"
              actions={
                <>
                  {can('note') && (
                    <button className="crm-btn-ghost h-7 px-2 text-[11px]" onClick={() => setReason('note')}>
                      <ChatText size={13} /> Note
                    </button>
                  )}
                  {can('assign_recruiter') && (
                    <button className="crm-btn-ghost h-7 px-2 text-[11px]" onClick={() => setDialog('assign')}>
                      <UserSwitch size={13} /> Assign
                    </button>
                  )}
                </>
              }
            >
              <dl className="grid grid-cols-2 gap-3">
                <KeyValue label="Recruiter">{name(app.recruiter_id)}</KeyValue>
                <KeyValue label="Hiring manager">{name(app.hiring_manager_id)}</KeyValue>
                {app.rejection_reason && <KeyValue label="Internal rejection reason">{app.rejection_reason}</KeyValue>}
                {app.on_hold_from && <KeyValue label="Held at">{STATUS_LABELS[app.on_hold_from]}</KeyValue>}
              </dl>
              <div className="mt-3 flex flex-wrap gap-2">
                {can('withdraw') && (
                  <button className="crm-btn-ghost h-7 px-2 text-[11px]" onClick={() => setReason('withdraw')}>
                    Candidate withdrew
                  </button>
                )}
                {can('reopen') && (
                  <button className="crm-btn-ghost h-7 px-2 text-[11px]" onClick={() => setReason('reopen')}>
                    Reopen
                  </button>
                )}
              </div>
            </Section>
          )}

          {!isInterviewerView && (
            <Section title="Timeline">
              {detail.events.length === 0 ? (
                <Empty title="No activity yet" />
              ) : (
                <ol className="relative space-y-3 border-l border-slate-200 pl-4">
                  {[...detail.events].reverse().map((ev) => (
                    <li key={ev.id} className="text-xs">
                      <span className="absolute -left-[5px] mt-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-blue-500" />
                      <div className="font-medium text-slate-800">{ev.summary}</div>
                      {ev.reason && <div className="mt-0.5 whitespace-pre-wrap text-slate-600">{ev.reason}</div>}
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {ev.actor_name} · {fmtDateTime(ev.created_at)}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </Section>
          )}

          {detail.job && (
            <Section title="Position">
              <div className="text-xs font-semibold text-slate-900">{detail.job.title}</div>
              <div className="text-[11px] text-slate-500">
                {detail.job.department} · {detail.job.location}
              </div>
              {detail.job.skills.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {detail.job.skills.map((s) => (
                    <Badge key={s}>{s}</Badge>
                  ))}
                </div>
              )}
              {detail.job.qualifications && <p className="mt-2 whitespace-pre-wrap text-[11px] text-slate-600">{detail.job.qualifications}</p>}
              {me.can.manage_recruitment && (
                <Link to={`/hr/recruitment/jobs/${detail.job.id}`} className="mt-2 inline-block text-[11px] text-blue-700 hover:underline">
                  Open job opening
                </Link>
              )}
            </Section>
          )}
        </div>
      </div>

      <ReasonDialog appId={appId} version={app.version} action={reason} onClose={() => setReason(null)} />
      {dialog === 'screen' && <ScreeningDialog detail={detail} open onClose={() => setDialog(null)} />}
      {dialog === 'schedule' && <InterviewDialog appId={appId} open onClose={() => setDialog(null)} />}
      {reschedule && <InterviewDialog appId={appId} interview={reschedule} open onClose={() => setReschedule(null)} />}
      <CancelInterviewDialog interview={cancelIv} onClose={() => setCancelIv(null)} />
      <CompleteInterviewDialog interview={completeIv} onClose={() => setCompleteIv(null)} />
      <EvaluationDialog interview={evaluate} candidateName={app.full_name} onClose={() => setEvaluate(null)} />
      {dialog === 'hm' && <HmDecisionDialog detail={detail} open onClose={() => setDialog(null)} />}
      {dialog === 'submit' && <SubmitApprovalDialog detail={detail} open onClose={() => setDialog(null)} />}
      {dialog === 'final' && <FinalDecisionDialog appId={appId} open onClose={() => setDialog(null)} />}
      {dialog === 'assign' && <AssignRecruiterDialog appId={appId} current={app.recruiter_id ?? null} open onClose={() => setDialog(null)} />}
      {dialog === 'offer' && <OfferDialog appId={appId} open onClose={() => setDialog(null)} />}
      {editOffer && <OfferDialog appId={appId} offerId={editOffer.id} initial={editOffer.details} open onClose={() => setEditOffer(null)} />}
      {dialog === 'revise' && <ReviseOfferDialog appId={appId} onClose={() => setDialog(null)} />}
      <OfferActionDialog offerId={offerAction?.id ?? null} action={offerAction?.action ?? null} onClose={() => setOfferAction(null)} />
      <EmailDialog appId={appId} templateKey={email} onClose={() => setEmail(null)} />
    </>
  );
};
