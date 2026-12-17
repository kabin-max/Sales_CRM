import React, { useState } from 'react';
import { Plus } from '@phosphor-icons/react';
import { useToast } from '@/context/ToastContext';
import { hrApi, type GoalView, type OrgDepartment, type PerformanceReviewView, type Person, type PipView } from '@/lib/hrms/api';
import { Badge, Empty, ErrorState, Field, FormError, Loading, Modal, PageHeader, Section, fmtDate, nepalToday, useHrLoad, useSubmit } from '../recruitment/ui';

export const MyPerformancePage: React.FC = () => {
  const { showToast } = useToast();
  const [goalModal, setGoalModal] = useState<GoalView | null>(null);
  const [selfModal, setSelfModal] = useState<PerformanceReviewView | null>(null);

  const load = useHrLoad(async () => {
    const [goals, reviews, pips] = await Promise.all([
      hrApi.goals({ mine: true }),
      hrApi.performanceReviews({ mine: true }),
      hrApi.pips({ mine: true }),
    ]);
    return { goals, reviews, pips };
  }, []);

  return (
    <div className="crm-page">
      <PageHeader title="My Performance & Goals" subtitle="Assigned KPIs, self-assessments, appraisal history, and improvement plans." />

      <Section title="Goals & KPIs">
        {load.error ? (
          <ErrorState message={load.error} onRetry={load.reload} />
        ) : load.loading && !load.data ? (
          <Loading rows={3} />
        ) : !load.data?.goals.length ? (
          <Empty title="No goals assigned yet" />
        ) : (
          <div className="space-y-2.5">
            {load.data.goals.map((g) => (
              <div key={g.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-900">{g.title}</span>
                    <Badge tone={g.status === 'completed' ? 'emerald' : g.status === 'at_risk' ? 'rose' : 'blue'}>{g.progress_pct}%</Badge>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    KPI: {g.kpi_name} {g.target_value !== null ? `· Achievement ${g.actual_value}/${g.target_value} ${g.unit ?? ''}` : ''} · Due {fmtDate(g.due_date)}
                  </div>
                </div>
                {g.scope === 'individual' && (
                  <button type="button" onClick={() => setGoalModal(g)} className="crm-btn-secondary h-7 px-2.5 text-[11px] shrink-0">
                    Update Progress
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="Performance Reviews & Appraisals">
        {!load.data?.reviews.length ? (
          <Empty title="No performance reviews yet" />
        ) : (
          <div className="overflow-x-auto -mx-4">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Cycle</th>
                  <th>Due</th>
                  <th>Self Rating</th>
                  <th>Manager Rating</th>
                  <th>Final Rating</th>
                  <th>Status</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {load.data.reviews.map((r) => (
                  <tr key={r.id}>
                    <td className="font-semibold text-slate-900">{r.cycle_name}</td>
                    <td className="font-mono text-xs">{r.due_date}</td>
                    <td className="text-xs">{r.self_rating ?? '—'}</td>
                    <td className="text-xs">{r.manager_rating ?? '—'}</td>
                    <td className="text-xs font-semibold">{r.final_rating ?? '—'}</td>
                    <td><Badge tone={r.status === 'completed' ? 'emerald' : 'amber'}>{r.status.replace('_', ' ')}</Badge></td>
                    <td className="text-right">
                      {r.status === 'pending_self' && (
                        <button type="button" onClick={() => setSelfModal(r)} className="crm-btn-primary h-7 px-2.5 text-[11px]">
                          Submit Self-Assessment
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {load.data && load.data.pips.length > 0 && (
        <Section title="Performance Improvement Plans">
          <div className="space-y-2">
            {load.data.pips.map((p) => (
              <div key={p.id} className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">{p.start_date} → {p.end_date}</span>
                  <Badge tone={p.status === 'active' ? 'amber' : 'neutral'}>{p.status.replace('_', ' ')}</Badge>
                </div>
                <p className="mt-1 text-slate-700">{p.gaps}</p>
              </div>
            ))}
          </div>
        </Section>
      )}

      {goalModal && (
        <UpdateGoalModal
          goal={goalModal}
          onClose={() => setGoalModal(null)}
          onSaved={() => {
            setGoalModal(null);
            showToast('Goal progress updated', 'success');
            load.reload();
          }}
        />
      )}

      {selfModal && (
        <SelfAssessmentModal
          review={selfModal}
          onClose={() => setSelfModal(null)}
          onSaved={() => {
            setSelfModal(null);
            showToast('Self-assessment submitted', 'success');
            load.reload();
          }}
        />
      )}
    </div>
  );
};

export const HrPerformancePage: React.FC = () => {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'goals' | 'reviews' | 'pips'>('goals');
  const [goalOpen, setGoalOpen] = useState(false);
  const [cycleOpen, setCycleOpen] = useState(false);
  const [pipOpen, setPipOpen] = useState(false);
  const [reviewAction, setReviewAction] = useState<{ rev: PerformanceReviewView; stage: 'manager' | 'hr' | 'approve' } | null>(null);
  const [pipUpdate, setPipUpdate] = useState<PipView | null>(null);

  const load = useHrLoad(async () => {
    const me = await hrApi.me();
    const [goals, cycles, reviews, pips, people, depts] = await Promise.all([
      hrApi.goals(),
      hrApi.reviewCycles(),
      hrApi.performanceReviews(),
      hrApi.pips(),
      hrApi.people().catch(() => [] as Person[]),
      hrApi.departments().catch(() => [] as OrgDepartment[]),
    ]);
    return { me, goals, cycles, reviews, pips, people, depts };
  }, []);

  return (
    <div className="crm-page">
      <PageHeader
        title="Performance Management"
        subtitle="Goals & KPIs, review cycles, appraisal approvals, and confidential PIPs."
        actions={
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setGoalOpen(true)} className="crm-btn-secondary h-8">
              <Plus size={14} weight="bold" /> Assign Goal
            </button>
            {load.data?.me.can.administer_hr && (
              <button type="button" onClick={() => setCycleOpen(true)} className="crm-btn-primary h-8">
                <Plus size={14} weight="bold" /> New Review Cycle
              </button>
            )}
            <button type="button" onClick={() => setPipOpen(true)} className="crm-btn-secondary h-8">
              <Plus size={14} weight="bold" /> Start PIP
            </button>
          </div>
        }
      />

      <div className="flex gap-1 border-b border-slate-200 pb-px">
        {([
          ['goals', `Goals & KPIs (${load.data?.goals.length ?? 0})`],
          ['reviews', `Reviews & Appraisals (${load.data?.reviews.length ?? 0})`],
          ['pips', `PIPs (${load.data?.pips.length ?? 0})`],
        ] as const).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`rounded-t-md px-3 py-2 text-xs font-semibold ${tab === k ? 'border-b-2 border-blue-600 text-blue-700' : 'text-slate-500 hover:text-slate-800'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {load.error ? (
        <div className="crm-card"><ErrorState message={load.error} onRetry={load.reload} /></div>
      ) : load.loading && !load.data ? (
        <div className="crm-card"><Loading rows={5} /></div>
      ) : load.data && tab === 'goals' && (
        <Section title="Goals & KPIs">
          {!load.data.goals.length ? (
            <Empty title="No goals created yet" />
          ) : (
            <div className="overflow-x-auto -mx-4">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Goal / KPI</th>
                    <th>Owner</th>
                    <th>Target / Actual</th>
                    <th>Due Date</th>
                    <th>Progress</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {load.data.goals.map((g) => (
                    <tr key={g.id}>
                      <td>
                        <div className="font-semibold text-slate-900">{g.title}</div>
                        <div className="text-[11px] text-slate-500">{g.kpi_name}</div>
                      </td>
                      <td className="text-xs">{g.employee_name || g.department_name || 'Organization'}</td>
                      <td className="text-xs tabular-nums">{g.target_value !== null ? `${g.actual_value} / ${g.target_value} ${g.unit ?? ''}` : '—'}</td>
                      <td className="font-mono text-xs">{g.due_date}</td>
                      <td className="text-xs font-semibold">{g.progress_pct}%</td>
                      <td><Badge tone={g.status === 'completed' ? 'emerald' : g.status === 'at_risk' ? 'rose' : 'blue'}>{g.status.replace('_', ' ')}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {load.data && tab === 'reviews' && (
        <div className="space-y-4">
          <Section title="Review Cycles">
            {!load.data.cycles.length ? (
              <Empty title="No review cycles created" />
            ) : (
              <div className="flex flex-wrap gap-2">
                {load.data.cycles.map((c) => (
                  <div key={c.id} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                    <div className="font-semibold text-slate-900">{c.name}</div>
                    <div className="text-[11px] text-slate-500 capitalize">{c.cycle_type.replace('_', ' ')} · Due {c.due_date} · {c.status}</div>
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section title="Employee Reviews & Appraisals">
            {!load.data.reviews.length ? (
              <Empty title="No employee reviews in progress" />
            ) : (
              <div className="overflow-x-auto -mx-4">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Cycle</th>
                      <th>Self</th>
                      <th>Manager</th>
                      <th>Final</th>
                      <th>Recommendations</th>
                      <th>Status</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {load.data.reviews.map((r) => (
                      <tr key={r.id}>
                        <td className="font-semibold text-slate-900">{r.employee_name}</td>
                        <td className="text-xs">{r.cycle_name}</td>
                        <td className="text-xs">{r.self_rating ?? '—'}</td>
                        <td className="text-xs">{r.manager_rating ?? '—'}</td>
                        <td className="text-xs font-semibold">{r.final_rating ?? '—'}</td>
                        <td className="text-[11px] text-slate-600">
                          {r.salary_revision_recommended ? `Salary +${r.recommended_salary_pct ?? 0}% ` : ''}
                          {r.promotion_recommended ? 'Promotion' : ''}
                          {!r.salary_revision_recommended && !r.promotion_recommended ? '—' : ''}
                        </td>
                        <td><Badge tone={r.status === 'completed' ? 'emerald' : 'amber'}>{r.status.replace('_', ' ')}</Badge></td>
                        <td className="text-right">
                          {r.status === 'pending_manager' && (
                            <button type="button" onClick={() => setReviewAction({ rev: r, stage: 'manager' })} className="crm-btn-primary h-7 px-2.5 text-[11px]">
                              Evaluate
                            </button>
                          )}
                          {r.status === 'pending_hr' && load.data!.me.can.administer_hr && (
                            <button type="button" onClick={() => setReviewAction({ rev: r, stage: 'hr' })} className="crm-btn-primary h-7 px-2.5 text-[11px]">
                              HR Review
                            </button>
                          )}
                          {r.status === 'pending_approval' && (load.data!.me.can.final_approve || load.data!.me.can.admin) && (
                            <button type="button" onClick={() => setReviewAction({ rev: r, stage: 'approve' })} className="crm-btn-primary h-7 px-2.5 text-[11px]">
                              Approve
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      )}

      {load.data && tab === 'pips' && (
        <Section title="Performance Improvement Plans">
          {!load.data.pips.length ? (
            <Empty title="No PIPs active" />
          ) : (
            <div className="space-y-2.5">
              {load.data.pips.map((p) => (
                <div key={p.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-900">{p.employee_name}</span>
                      <span className="ml-2 text-slate-500">{p.start_date} → {p.end_date}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={p.status === 'active' ? 'amber' : p.status === 'completed_success' ? 'emerald' : 'neutral'}>{p.status.replace('_', ' ')}</Badge>
                      <button type="button" onClick={() => setPipUpdate(p)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">Check-in / Update</button>
                    </div>
                  </div>
                  <p className="mt-1 text-slate-600">{p.gaps}</p>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {load.data && (
        <>
          <AssignGoalModal
            open={goalOpen}
            onClose={() => setGoalOpen(false)}
            people={load.data.people}
            depts={load.data.depts}
            onSaved={() => {
              setGoalOpen(false);
              showToast('Goal assigned', 'success');
              load.reload();
            }}
          />
          <NewCycleModal
            open={cycleOpen}
            onClose={() => setCycleOpen(false)}
            onSaved={() => {
              setCycleOpen(false);
              showToast('Review cycle launched', 'success');
              load.reload();
            }}
          />
          <NewPipModal
            open={pipOpen}
            onClose={() => setPipOpen(false)}
            people={load.data.people}
            onSaved={() => {
              setPipOpen(false);
              showToast('PIP initiated', 'success');
              load.reload();
            }}
          />
        </>
      )}

      {reviewAction && (
        <ReviewStageModal
          rev={reviewAction.rev}
          stage={reviewAction.stage}
          onClose={() => setReviewAction(null)}
          onSaved={() => {
            setReviewAction(null);
            showToast('Review updated', 'success');
            load.reload();
          }}
        />
      )}

      {pipUpdate && (
        <UpdatePipModal
          pip={pipUpdate}
          onClose={() => setPipUpdate(null)}
          onSaved={() => {
            setPipUpdate(null);
            showToast('PIP updated', 'success');
            load.reload();
          }}
        />
      )}
    </div>
  );
};

// ---- Modals ----

const UpdateGoalModal: React.FC<{ goal: GoalView; onClose: () => void; onSaved: () => void }> = ({ goal, onClose, onSaved }) => {
  const { busy, error, submit } = useSubmit();
  const [actual, setActual] = useState(String(goal.actual_value));
  const [progress, setProgress] = useState(String(goal.progress_pct));
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.updateGoal(goal.id, { actual_value: Number(actual), progress_pct: Number(progress) }));
    if (res) onSaved();
  };
  return (
    <Modal open title={`Update Progress — ${goal.title}`} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Actual (${goal.unit ?? 'value'})`}><input type="number" min="0" step="0.01" className="crm-input w-full" value={actual} onChange={(e) => setActual(e.target.value)} /></Field>
          <Field label="Progress (%)"><input type="number" min="0" max="100" className="crm-input w-full" value={progress} onChange={(e) => setProgress(e.target.value)} /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Update'}</button>
        </div>
      </form>
    </Modal>
  );
};

const SelfAssessmentModal: React.FC<{ review: PerformanceReviewView; onClose: () => void; onSaved: () => void }> = ({ review, onClose, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [rating, setRating] = useState('4');
  const [text, setText] = useState('');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.actOnReview(review.id, { stage: 'self', self_rating: Number(rating), self_assessment: text }));
    if (res) onSaved();
  };
  return (
    <Modal open title={`Self-Assessment — ${review.cycle_name}`} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Self Rating (1–5)" required error={fields.self_rating}><input type="number" min="1" max="5" step="0.5" className="crm-input w-full" required value={rating} onChange={(e) => setRating(e.target.value)} /></Field>
        <Field label="Self Assessment" required error={fields.self_assessment}><textarea className="crm-textarea w-full" rows={4} required value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Submitting…' : 'Submit'}</button>
        </div>
      </form>
    </Modal>
  );
};

const AssignGoalModal: React.FC<{ open: boolean; onClose: () => void; people: Person[]; depts: OrgDepartment[]; onSaved: () => void }> = ({ open, onClose, people, depts, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const today = nepalToday();
  const [scope, setScope] = useState<'individual' | 'department'>('individual');
  const [profileId, setProfileId] = useState(people[0]?.id ?? '');
  const [deptId, setDeptId] = useState(depts[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [kpi, setKpi] = useState('');
  const [target, setTarget] = useState('100');
  const [unit, setUnit] = useState('%');
  const [startDate, setStartDate] = useState(today);
  const [dueDate, setDueDate] = useState(today);
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() =>
      hrApi.createGoal({
        scope,
        profile_id: scope === 'individual' ? profileId : null,
        org_department_id: scope === 'department' ? deptId : null,
        title,
        kpi_name: kpi,
        target_value: target ? Number(target) : null,
        unit: unit || null,
        start_date: startDate,
        due_date: dueDate,
      }),
    );
    if (res) onSaved();
  };
  return (
    <Modal open={open} title="Assign Goal & KPI" onClose={onClose} busy={busy} size="lg">
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Scope">
            <select className="crm-select w-full" value={scope} onChange={(e) => setScope(e.target.value as 'individual' | 'department')}>
              <option value="individual">Individual Employee</option>
              <option value="department">Department Goal</option>
            </select>
          </Field>
          {scope === 'individual' ? (
            <Field label="Employee" required error={fields.profile_id}>
              <select className="crm-select w-full" required value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                <option value="">Select employee</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </select>
            </Field>
          ) : (
            <Field label="Department" required error={fields.org_department_id}>
              <select className="crm-select w-full" required value={deptId} onChange={(e) => setDeptId(e.target.value)}>
                <option value="">Select department</option>
                {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Goal Title" required error={fields.title}><input className="crm-input w-full" required value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="KPI Name" required error={fields.kpi_name}><input className="crm-input w-full" required value={kpi} onChange={(e) => setKpi(e.target.value)} /></Field>
          <Field label="Target Value"><input type="number" min="0" className="crm-input w-full" value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
          <Field label="Unit"><input className="crm-input w-full" value={unit} onChange={(e) => setUnit(e.target.value)} /></Field>
          <Field label="Start Date" required><input type="date" className="crm-input w-full" required value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
          <Field label="Due Date" required error={fields.due_date}><input type="date" className="crm-input w-full" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Assigning…' : 'Assign Goal'}</button>
        </div>
      </form>
    </Modal>
  );
};

const NewCycleModal: React.FC<{ open: boolean; onClose: () => void; onSaved: () => void }> = ({ open, onClose, onSaved }) => {
  const { busy, error, submit } = useSubmit();
  const today = nepalToday();
  const [name, setName] = useState('');
  const [type, setType] = useState<'quarterly' | 'half_yearly' | 'annual'>('quarterly');
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [due, setDue] = useState(today);
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.createReviewCycle({ name, cycle_type: type, period_start: start, period_end: end, due_date: due, open_now: true }));
    if (res) onSaved();
  };
  return (
    <Modal open={open} title="Launch Performance Review Cycle" onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Cycle Name" required><input className="crm-input w-full" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Q4 2026 Performance Review" /></Field>
        <Field label="Cycle Type">
          <select className="crm-select w-full" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="quarterly">Quarterly</option>
            <option value="half_yearly">Half-Yearly</option>
            <option value="annual">Annual</option>
          </select>
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Start" required><input type="date" className="crm-input w-full" required value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label="End" required><input type="date" className="crm-input w-full" required value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
          <Field label="Due Date" required><input type="date" className="crm-input w-full" required value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Launching…' : 'Open Cycle'}</button>
        </div>
      </form>
    </Modal>
  );
};

const ReviewStageModal: React.FC<{ rev: PerformanceReviewView; stage: 'manager' | 'hr' | 'approve'; onClose: () => void; onSaved: () => void }> = ({ rev, stage, onClose, onSaved }) => {
  const { busy, error, submit } = useSubmit();
  const [rating, setRating] = useState(String(rev.final_rating ?? rev.manager_rating ?? rev.self_rating ?? 4));
  const [notes, setNotes] = useState('');
  const [salaryRev, setSalaryRev] = useState(rev.salary_revision_recommended);
  const [salaryPct, setSalaryPct] = useState(String(rev.recommended_salary_pct ?? 10));
  const [promo, setPromo] = useState(rev.promotion_recommended);

  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload =
      stage === 'manager'
        ? { stage, manager_rating: Number(rating), manager_feedback: notes, salary_revision_recommended: salaryRev, recommended_salary_pct: salaryRev ? Number(salaryPct) : null, promotion_recommended: promo }
        : stage === 'hr'
          ? { stage, final_rating: Number(rating), hr_notes: notes, salary_revision_recommended: salaryRev, recommended_salary_pct: salaryRev ? Number(salaryPct) : null, promotion_recommended: promo }
          : { stage, final_rating: Number(rating), approval_notes: notes };
    const res = await submit(() => hrApi.actOnReview(rev.id, payload));
    if (res) onSaved();
  };

  return (
    <Modal open title={`${stage === 'manager' ? 'Manager Evaluation' : stage === 'hr' ? 'HR Appraisal Review' : 'Management Approval'} — ${rev.employee_name}`} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Rating (1–5)" required><input type="number" min="1" max="5" step="0.5" className="crm-input w-full" required value={rating} onChange={(e) => setRating(e.target.value)} /></Field>
        <Field label={stage === 'approve' ? 'Approval Notes' : 'Feedback / Notes'} required={stage !== 'hr'}>
          <textarea className="crm-textarea w-full" rows={3} required={stage !== 'hr'} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {stage !== 'approve' && (
          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2"><input type="checkbox" checked={salaryRev} onChange={(e) => setSalaryRev(e.target.checked)} /> Recommend salary revision</label>
            {salaryRev && (
              <Field label="Recommended increase (%)"><input type="number" min="0" max="100" step="0.5" className="crm-input w-full" value={salaryPct} onChange={(e) => setSalaryPct(e.target.value)} /></Field>
            )}
            <label className="flex items-center gap-2"><input type="checkbox" checked={promo} onChange={(e) => setPromo(e.target.checked)} /> Recommend promotion</label>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Submit'}</button>
        </div>
      </form>
    </Modal>
  );
};

const NewPipModal: React.FC<{ open: boolean; onClose: () => void; people: Person[]; onSaved: () => void }> = ({ open, onClose, people, onSaved }) => {
  const { busy, error, submit } = useSubmit();
  const today = nepalToday();
  const [profileId, setProfileId] = useState(people[0]?.id ?? '');
  const [gaps, setGaps] = useState('');
  const [objText, setObjText] = useState('');
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() =>
      hrApi.createPip({
        profile_id: profileId,
        gaps,
        objectives: [{ text: objText, target: 'Achieve target within PIP period', done: false }],
        start_date: start,
        end_date: end,
      }),
    );
    if (res) onSaved();
  };
  return (
    <Modal open={open} title="Initiate Performance Improvement Plan (PIP)" onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Employee" required>
          <select className="crm-select w-full" required value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            <option value="">Select employee</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </Field>
        <Field label="Performance Gaps" required><textarea className="crm-textarea w-full" rows={2} required value={gaps} onChange={(e) => setGaps(e.target.value)} /></Field>
        <Field label="Primary Improvement Objective" required><input className="crm-input w-full" required value={objText} onChange={(e) => setObjText(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start Date" required><input type="date" className="crm-input w-full" required value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label="End Date" required><input type="date" className="crm-input w-full" required value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Creating…' : 'Create PIP'}</button>
        </div>
      </form>
    </Modal>
  );
};

const UpdatePipModal: React.FC<{ pip: PipView; onClose: () => void; onSaved: () => void }> = ({ pip, onClose, onSaved }) => {
  const { busy, error, submit } = useSubmit();
  const [status, setStatus] = useState(pip.status);
  const [note, setNote] = useState('');
  const [rating, setRating] = useState<'on_track' | 'needs_improvement' | 'at_risk' | 'met'>('on_track');
  const [finalEval, setFinalEval] = useState(pip.final_evaluation ?? '');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.updatePip(pip.id, { status, progress_note: note || null, progress_rating: rating, final_evaluation: finalEval || null }));
    if (res) onSaved();
  };
  return (
    <Modal open title={`PIP Check-in — ${pip.employee_name}`} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Status">
            <select className="crm-select w-full" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="active">Active</option>
              <option value="extended">Extended</option>
              <option value="completed_success">Completed (Success)</option>
              <option value="completed_failed">Completed (Unsuccessful)</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </Field>
          <Field label="Progress Rating">
            <select className="crm-select w-full" value={rating} onChange={(e) => setRating(e.target.value as typeof rating)}>
              <option value="on_track">On track</option>
              <option value="needs_improvement">Needs improvement</option>
              <option value="at_risk">At risk</option>
              <option value="met">Met</option>
            </select>
          </Field>
        </div>
        <Field label="Check-in Notes"><textarea className="crm-textarea w-full" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <Field label="Final Evaluation (when closing)"><textarea className="crm-textarea w-full" rows={2} value={finalEval} onChange={(e) => setFinalEval(e.target.value)} /></Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Save Update'}</button>
        </div>
      </form>
    </Modal>
  );
};
