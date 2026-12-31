import React, { useEffect, useMemo, useState } from 'react';
import { Plus } from '@phosphor-icons/react';
import { useToast } from '@/context/ToastContext';
import { fileToUpload, hrApi, type HrLeaveType, type Person } from '@/lib/hrms/api';
import {
  decideLeaveRequest,
  isWorkingLeaveDate,
  loadEarlierLeave,
  nextWorkingLeaveDate,
  scheduleLeaveEndDate,
} from '@/lib/leaveQueue';
import { Badge, Empty, ErrorState, Field, FormError, Loading, Modal, PageHeader, Section, nepalToday, useHrLoad, useSubmit } from '../recruitment/ui';

export const MyLeavePage: React.FC = () => {
  const { showToast } = useToast();
  const today = nepalToday();
  const year = Number(today.slice(0, 4));
  const [leaveTypeId, setLeaveTypeId] = useState('');
  const [startDate, setStartDate] = useState(today);
  const [daysInput, setDaysInput] = useState('1');
  const [startTouched, setStartTouched] = useState(false);
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const { busy, error, fields, submit } = useSubmit();

  const load = useHrLoad(async () => {
    const [types, balances, requests, settings, holidays] = await Promise.all([
      hrApi.leaveTypes(),
      hrApi.leaveBalances({ mine: true, year }),
      hrApi.leaveRequests({ mine: true }),
      hrApi.attendanceSettings(),
      hrApi.holidays(),
    ]);
    return { types: types.filter((t) => t.is_active), balances, requests, settings, holidays };
  }, [year], 'my-leave');

  const weekendDays = load.data?.settings.weekend_days ?? [6];
  const holidaySet = useMemo(
    () => new Set((load.data?.holidays ?? []).filter((h) => !h.is_optional).map((h) => h.holiday_date)),
    [load.data?.holidays],
  );

  useEffect(() => {
    if (!load.data || startTouched) return;
    const next = nextWorkingLeaveDate(today, weekendDays, holidaySet);
    if (next !== startDate) setStartDate(next);
  }, [load.data, startTouched, today, weekendDays, holidaySet, startDate]);

  const parsedDays = Number(daysInput);
  const validDays = Number.isInteger(parsedDays) && parsedDays >= 1 && parsedDays <= 365 ? parsedDays : null;
  const startIsOffDay = Boolean(startDate && !isWorkingLeaveDate(startDate, weekendDays, holidaySet));
  const scheduledEndDate =
    startDate && validDays && !startIsOffDay
      ? scheduleLeaveEndDate(startDate, validDays, weekendDays, holidaySet)
      : null;

  const selectedType = load.data?.types.find((t) => t.id === leaveTypeId) ?? load.data?.types[0];

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    const typeId = leaveTypeId || selectedType?.id;
    if (!typeId) return;
    const upload = file ? await fileToUpload(file) : undefined;
    const res = await submit(() =>
      hrApi.applyLeave({ leave_type_id: typeId, start_date: startDate, days: Number(daysInput), reason, file: upload }),
    );
    if (res) {
      setReason('');
      setDaysInput('1');
      setFile(null);
      showToast('Leave request submitted', 'success');
    }
  };

  return (
    <div className="crm-page">
      <PageHeader title="My Leave" subtitle="Leave balances, applications, and approval tracking." />

      {load.data && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {load.data.balances.map((b) => (
            <div key={b.leave_type_id} className="crm-kpi-card">
              <span className="crm-kpi-label truncate">{b.leave_type_name}</span>
              <div className="mt-1 crm-kpi-value">{b.requires_balance ? `${b.remaining_days}d` : '∞'}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {b.requires_balance ? `Used ${b.used_days} · Pend ${b.pending_days}` : 'Unpaid'}
              </div>
            </div>
          ))}
        </div>
      )}

      <Section title="Apply for Leave">
        <form onSubmit={handleApply} className="space-y-3">
          <FormError message={error} />
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <Field label="Leave type" required>
              <select
                className="crm-select w-full"
                value={leaveTypeId || selectedType?.id || ''}
                onChange={(e) => setLeaveTypeId(e.target.value)}
              >
                {(load.data?.types ?? []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} {t.is_paid ? '' : '(Unpaid)'}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Start date" required error={fields.start_date}>
              <input
                type="date"
                className="crm-input w-full"
                required
                value={startDate}
                onChange={(e) => {
                  setStartTouched(true);
                  setStartDate(e.target.value);
                }}
              />
            </Field>
            <Field
              label="Leave for (days)"
              required
              error={fields.days ?? fields.end_date}
              hint={
                startIsOffDay
                  ? 'Start date falls on a weekend or holiday'
                  : scheduledEndDate
                    ? `Ends on ${scheduledEndDate}`
                    : undefined
              }
            >
              <input
                type="number"
                min={1}
                max={365}
                step={1}
                className="crm-input w-full tabular-nums"
                required
                value={daysInput}
                onChange={(e) => setDaysInput(e.target.value)}
              />
            </Field>
            <Field label={`Supporting document${selectedType?.requires_document ? ' *' : ' (optional)'}`} error={fields.file}>
              <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-xs pt-1" />
            </Field>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 items-end">
            <Field label="Reason" required error={fields.reason} className="flex-1 w-full">
              <input className="crm-input w-full" required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Explain your leave request…" />
            </Field>
            <button type="submit" disabled={busy} className="crm-btn-primary h-9 shrink-0">
              {busy ? 'Submitting…' : 'Submit Leave Request'}
            </button>
          </div>
        </form>
      </Section>

      <Section title="My Leave History">
        {load.error ? (
          <ErrorState message={load.error} onRetry={load.reload} />
        ) : load.loading && !load.data ? (
          <Loading rows={4} />
        ) : !load.data?.requests.length ? (
          <Empty title="No leave requests submitted yet" />
        ) : (
          <div className="overflow-x-auto -mx-4">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Dates</th>
                  <th>Working Days</th>
                  <th>Reason</th>
                  <th>Workflow</th>
                  <th>Status</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {load.data.requests.map((r) => (
                  <tr key={r.id}>
                    <td className="font-semibold text-slate-900">{r.leave_type_name}</td>
                    <td className="font-mono text-xs">{r.start_date} → {r.end_date}</td>
                    <td className="tabular-nums text-xs">{r.effective_days}d</td>
                    <td className="text-xs text-slate-600">{r.reason}</td>
                    <td className="text-[11px] text-slate-500">
                      Mgr: {r.manager_status ?? 'skipped'}
                    </td>
                    <td>
                      <Badge tone={r.status === 'approved' ? 'emerald' : r.status === 'rejected' ? 'rose' : r.status === 'pending' ? 'amber' : 'neutral'}>
                        {r.status}
                      </Badge>
                    </td>
                    <td className="text-right">
                      {r.status === 'pending' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await hrApi.cancelLeave(r.id);
                            showToast('Leave request cancelled', 'info');
                            load.reload();
                          }}
                          className="crm-btn-secondary h-7 px-2.5 text-[11px]"
                        >
                          Cancel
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
  );
};

export const HrLeavePage: React.FC = () => {
  const { showToast } = useToast();
  const year = Number(nepalToday().slice(0, 4));
  const [tab, setTab] = useState<'requests' | 'balances' | 'policies'>('requests');
  const [policyModal, setPolicyModal] = useState<Partial<HrLeaveType> | null>(null);
  const [balModal, setBalModal] = useState(false);

  const load = useHrLoad(async () => {
    const me = await hrApi.me();
    const [allRequests, balances, types, people, earlier] = await Promise.all([
      hrApi.leaveRequests(),
      hrApi.leaveBalances({ year }),
      hrApi.leaveTypes(),
      me.can.administer_hr || me.can.manage_recruitment ? hrApi.people() : Promise.resolve([] as Person[]),
      loadEarlierLeave().catch(() => []),
    ]);
    // Leave is often requested for next year, and a pending request must never be hidden.
    const requests = allRequests.filter((r) => r.status === 'pending' || r.end_date >= `${year}-01-01`);
    return { me, requests, balances, types, people, earlier: earlier.filter((r) => r.status === 'pending') };
  }, [year], 'leave');

  const decide = async (id: string, decision: 'approve' | 'reject') => {
    try {
      await hrApi.decideLeave(id, { decision });
      showToast(`Leave ${decision === 'approve' ? 'approved' : 'rejected'}`, 'success');
      load.reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    }
  };

  const decideEarlier = async (id: string, status: 'approved' | 'rejected') => {
    try {
      await decideLeaveRequest(id, status);
      showToast(`Leave ${status}`, 'success');
      load.reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    }
  };

  const pendingCount = load.data ? load.data.requests.filter((r) => r.status === 'pending').length + load.data.earlier.length : 0;

  return (
    <div className="crm-page">
      <PageHeader
        title="Leave Management"
        subtitle="Manager & HR approvals, employee leave balances, and configurable policies."
        actions={
          load.data?.me.can.administer_hr && (
            <div className="flex gap-2">
              <button type="button" onClick={() => setBalModal(true)} className="crm-btn-secondary h-8">
                Adjust Balance
              </button>
              <button type="button" onClick={() => setPolicyModal({ is_active: true, is_paid: true, requires_balance: true, requires_hr_verification: true, default_days: 12 })} className="crm-btn-primary h-8">
                <Plus size={14} weight="bold" /> Add Leave Policy
              </button>
            </div>
          )
        }
      />

      <div className="flex gap-1 border-b border-slate-200 pb-px">
        {([
          ['requests', `Leave Requests (${pendingCount} pending)`],
          ['balances', 'Employee Balances'],
          ['policies', 'Leave Policies'],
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
      ) : load.data && tab === 'requests' && (
        <Section title="Leave Requests">
          {!load.data.requests.length ? (
            <Empty title="No leave requests" />
          ) : (
            <div className="overflow-x-auto -mx-4">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Type</th>
                    <th>Dates</th>
                    <th>Days</th>
                    <th>Reason</th>
                    <th>Stage</th>
                    <th>Status</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {load.data.requests.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <div className="font-semibold text-slate-900">{r.employee_name}</div>
                        <div className="text-[11px] text-slate-500 capitalize">{r.department_code}</div>
                      </td>
                      <td className="text-xs font-medium">{r.leave_type_name}</td>
                      <td className="font-mono text-xs">{r.start_date} → {r.end_date}</td>
                      <td className="tabular-nums text-xs">{r.effective_days}d</td>
                      <td className="text-xs text-slate-600 max-w-xs truncate">{r.reason}</td>
                      <td className="text-[11px] text-slate-500">Mgr: {r.manager_status ?? 'skipped'}</td>
                      <td>
                        <Badge tone={r.status === 'approved' ? 'emerald' : r.status === 'rejected' ? 'rose' : r.status === 'pending' ? 'amber' : 'neutral'}>
                          {r.status}
                        </Badge>
                      </td>
                      <td className="text-right">
                        {r.status === 'pending' && r.user_id !== load.data!.me.profile_id && (
                          <div className="inline-flex gap-1.5">
                            <button type="button" onClick={() => decide(r.id, 'approve')} className="crm-btn-primary h-7 px-2.5 text-[11px]">Approve</button>
                            <button type="button" onClick={() => decide(r.id, 'reject')} className="crm-btn-secondary h-7 px-2.5 text-[11px]">Reject</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {load.data && tab === 'requests' && load.data.earlier.length > 0 && (
        <Section title="Earlier Requests">
          <p className="mb-3 text-xs text-slate-500">Sent before leave moved to this page. They do not change leave balances.</p>
          <ul className="divide-y divide-slate-100">
            {load.data.earlier.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0 text-xs">
                  <div className="font-semibold text-slate-900">{r.employee}</div>
                  <div className="text-slate-500">{r.type} · {r.dates} · {r.days}d · {r.reason}</div>
                </div>
                {r.userId !== load.data!.me.profile_id && (
                  <div className="inline-flex gap-1.5">
                    <button type="button" onClick={() => decideEarlier(r.id, 'approved')} className="crm-btn-primary h-7 px-2.5 text-[11px]">Approve</button>
                    <button type="button" onClick={() => decideEarlier(r.id, 'rejected')} className="crm-btn-secondary h-7 px-2.5 text-[11px]">Reject</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {load.data && tab === 'balances' && (
        <Section title={`Leave Balances (${year})`}>
          <div className="overflow-x-auto -mx-4">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Leave Type</th>
                  <th>Allotted</th>
                  <th>Carry Forward</th>
                  <th>Used</th>
                  <th>Remaining</th>
                </tr>
              </thead>
              <tbody>
                {load.data.balances.filter((b) => b.requires_balance).map((b) => (
                  <tr key={`${b.user_id}-${b.leave_type_id}`}>
                    <td className="font-semibold text-slate-900">{b.employee_name}</td>
                    <td className="text-xs">{b.leave_type_name}</td>
                    <td className="tabular-nums text-xs">{b.allotted_days}d</td>
                    <td className="tabular-nums text-xs">{b.carried_forward}d</td>
                    <td className="tabular-nums text-xs">{b.used_days}d</td>
                    <td className="tabular-nums text-xs font-semibold">{b.remaining_days}d</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {load.data && tab === 'policies' && (
        <Section title="Configurable Leave Types & Policies">
          <div className="overflow-x-auto -mx-4">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Leave Type</th>
                  <th>Entitlement</th>
                  <th>Accrual / Mo</th>
                  <th>Carry Forward Max</th>
                  <th>Paid</th>
                  <th>Doc Required</th>
                  {load.data.me.can.administer_hr && <th className="text-right">Edit</th>}
                </tr>
              </thead>
              <tbody>
                {load.data.types.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <div className="font-semibold text-slate-900">{t.name}</div>
                      <div className="text-[11px] font-mono text-slate-400">{t.code}</div>
                    </td>
                    <td className="tabular-nums text-xs">{t.requires_balance ? `${t.default_days}d` : 'Unlimited'}</td>
                    <td className="tabular-nums text-xs">{t.accrual_per_month}d</td>
                    <td className="tabular-nums text-xs">{t.carry_forward_max}d</td>
                    <td><Badge tone={t.is_paid ? 'emerald' : 'neutral'}>{t.is_paid ? 'Paid' : 'Unpaid'}</Badge></td>
                    <td className="text-xs">{t.requires_document ? 'Yes' : 'No'}</td>
                    {load.data!.me.can.administer_hr && (
                      <td className="text-right">
                        <button type="button" onClick={() => setPolicyModal(t)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">Edit</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {policyModal && (
        <LeavePolicyModal
          initial={policyModal}
          onClose={() => setPolicyModal(null)}
          onSaved={() => {
            setPolicyModal(null);
            showToast('Leave policy saved', 'success');
            load.reload();
          }}
        />
      )}
      {load.data && (
        <AdjustBalanceModal
          open={balModal}
          onClose={() => setBalModal(false)}
          people={load.data.people}
          types={load.data.types.filter((t) => t.requires_balance)}
          year={year}
          onSaved={() => {
            setBalModal(false);
            showToast('Leave balance updated', 'success');
            load.reload();
          }}
        />
      )}
    </div>
  );
};

const LeavePolicyModal: React.FC<{ initial: Partial<HrLeaveType>; onClose: () => void; onSaved: () => void }> = ({ initial, onClose, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [name, setName] = useState(initial.name ?? '');
  const [defaultDays, setDefaultDays] = useState(String(initial.default_days ?? 12));
  const [accrual, setAccrual] = useState(String(initial.accrual_per_month ?? 0));
  const [carryMax, setCarryMax] = useState(String(initial.carry_forward_max ?? 0));
  const [isPaid, setIsPaid] = useState(initial.is_paid ?? true);
  const [reqBal, setReqBal] = useState(initial.requires_balance ?? true);
  const [reqDoc, setReqDoc] = useState(initial.requires_document ?? false);

  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() =>
      hrApi.saveLeaveType(initial.id ?? null, {
        name,
        default_days: Number(defaultDays),
        accrual_per_month: Number(accrual),
        carry_forward_max: Number(carryMax),
        is_paid: isPaid,
        requires_balance: reqBal,
        requires_document: reqDoc,
        is_active: true,
      }),
    );
    if (res) onSaved();
  };

  return (
    <Modal open title={initial.id ? 'Edit Leave Policy' : 'New Leave Policy'} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Name" required error={fields.name}><input className="crm-input w-full" required value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Annual days"><input type="number" min="0" step="0.5" className="crm-input w-full" value={defaultDays} onChange={(e) => setDefaultDays(e.target.value)} /></Field>
          <Field label="Accrual / mo"><input type="number" min="0" step="0.25" className="crm-input w-full" value={accrual} onChange={(e) => setAccrual(e.target.value)} /></Field>
          <Field label="Carry max"><input type="number" min="0" step="0.5" className="crm-input w-full" value={carryMax} onChange={(e) => setCarryMax(e.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap gap-4 text-xs text-slate-700">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={isPaid} onChange={(e) => setIsPaid(e.target.checked)} /> Paid leave</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={reqBal} onChange={(e) => setReqBal(e.target.checked)} /> Track balance</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={reqDoc} onChange={(e) => setReqDoc(e.target.checked)} /> Require document</label>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Save Policy'}</button>
        </div>
      </form>
    </Modal>
  );
};

const AdjustBalanceModal: React.FC<{ open: boolean; onClose: () => void; people: Person[]; types: HrLeaveType[]; year: number; onSaved: () => void }> = ({ open, onClose, people, types, year, onSaved }) => {
  const { busy, error, submit } = useSubmit();
  const [userId, setUserId] = useState(people[0]?.id ?? '');
  const [typeId, setTypeId] = useState(types[0]?.id ?? '');
  const [allotted, setAllotted] = useState('18');
  const [carry, setCarry] = useState('0');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.updateLeaveBalance({ user_id: userId, leave_type_id: typeId, year, allotted_days: Number(allotted), carried_forward: Number(carry) }));
    if (res) onSaved();
  };
  return (
    <Modal open={open} title={`Adjust Leave Balance (${year})`} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Employee" required>
          <select className="crm-select w-full" required value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Select employee</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </Field>
        <Field label="Leave type" required>
          <select className="crm-select w-full" required value={typeId} onChange={(e) => setTypeId(e.target.value)}>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Allotted days" required><input type="number" min="0" step="0.5" className="crm-input w-full" required value={allotted} onChange={(e) => setAllotted(e.target.value)} /></Field>
          <Field label="Carried forward"><input type="number" min="0" step="0.5" className="crm-input w-full" value={carry} onChange={(e) => setCarry(e.target.value)} /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Save Balance'}</button>
        </div>
      </form>
    </Modal>
  );
};
