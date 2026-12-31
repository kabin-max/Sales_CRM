import React, { useRef, useState } from 'react';
import { CalendarBlank, Clock, NotePencil, Plus, SignIn, SignOut } from '@phosphor-icons/react';
import { useToast } from '@/context/ToastContext';
import { ATTENDANCE_MODES, hrApi, type AttendanceRecord, type AttendanceWorkMode, type Person } from '@/lib/hrms/api';
import { Badge, Empty, ErrorState, Field, FormError, Loading, Modal, PageHeader, Section, fmtDateTime, nepalToday, useHrLoad, useSubmit } from '../recruitment/ui';
import { MyOvertimeSection, previousMonth } from './OvertimeSections';

export const MyAttendancePage: React.FC = () => {
  const { showToast } = useToast();
  const today = nepalToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [workMode, setWorkMode] = useState<AttendanceWorkMode>('office');
  const [notes, setNotes] = useState('');
  const [busyClock, setBusyClock] = useState(false);
  const [corrOpen, setCorrOpen] = useState(false);

  const [yr, mo] = month.split('-').map(Number);
  // Read first and on its own, so the buttons don't wait for the monthly figures below.
  const clockRead = useRef<Promise<unknown>>(Promise.resolve());
  const clock = useHrLoad(
    () => {
      const read = hrApi.attendanceRecords({ mine: true, from: `${month}-01`, to: `${month}-31` });
      clockRead.current = read.catch(() => undefined);
      return read;
    },
    [month],
    'my-attendance-clock',
  );
  const load = useHrLoad(async () => {
    await clockRead.current;
    const last = previousMonth();
    const [mine, corrections, overtime, lastOvertime, overtimeRequests] = await Promise.all([
      hrApi.me().then(async (me) => ({ me, summary: await hrApi.attendanceSummary(yr, mo, me.profile_id ?? undefined) })),
      hrApi.attendanceCorrections({ mine: true }),
      hrApi.overtimePreview(month),
      month === last ? null : hrApi.overtimePreview(last),
      hrApi.overtimeRequests({ mine: true }),
    ]);
    return {
      summary: mine.summary.rows.find((r) => r.profile_id === mine.me.profile_id) ?? null,
      corrections,
      overtime,
      lastOvertime: lastOvertime && !lastOvertime.blocked_reason ? lastOvertime : null,
      overtimeRequests,
      overtimeByDate: new Map(overtime.days.map((d) => [d.date, d.overtime_minutes])),
    };
  }, [month], 'my-attendance');

  /** Shows a saved check-in or check-out at once; the page then reads the records again by itself. */
  const showSaved = (rec: AttendanceRecord) => {
    if (!clock.data) return;
    const records = [rec, ...clock.data.records.filter((r) => r.id !== rec.id)].sort((x, y) => y.work_date.localeCompare(x.work_date));
    clock.setData({
      ...clock.data,
      records: rec.work_date.startsWith(month) ? records : clock.data.records,
      today: rec.work_date === today ? rec : clock.data.today,
      open_shift: null,
    });
  };

  const doCheckIn = async () => {
    setBusyClock(true);
    try {
      showSaved(await hrApi.checkIn({ work_mode: workMode, notes: notes.trim() || undefined }));
      setNotes('');
      showToast('Checked in for today', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Check-in failed.', 'error');
    } finally {
      setBusyClock(false);
    }
  };

  const doCheckOut = async () => {
    setBusyClock(true);
    try {
      showSaved(await hrApi.checkOut({ notes: notes.trim() || undefined }));
      setNotes('');
      showToast('Checked out', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Check-out failed.', 'error');
    } finally {
      setBusyClock(false);
    }
  };

  const todayRec = clock.data?.today ?? null;
  const openShift = clock.data?.open_shift ?? null;

  return (
    <div className="crm-page">
      <PageHeader
        title="My Attendance"
        subtitle={`Portal check-in & check-out (Nepal Time · Today ${today})`}
        actions={
          <div className="flex items-center gap-2">
            <input type="month" className="crm-input h-8" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            <button type="button" onClick={() => setCorrOpen(true)} className="crm-btn-secondary h-8">
              <NotePencil size={14} weight="bold" /> Request Correction
            </button>
          </div>
        }
      />

      <Section title="Today's Check-in / Check-out">
        {openShift && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
            <span>Your shift from {fmtDateTime(openShift.check_in_at)} is still open.</span>
            <button type="button" disabled={busyClock} onClick={doCheckOut} className="crm-btn-primary h-8">
              <SignOut size={14} weight="bold" /> {busyClock ? 'Checking out…' : 'Check out of that shift'}
            </button>
          </div>
        )}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Clock size={16} weight="duotone" className="text-blue-600" />
              <span className="text-sm font-semibold text-slate-900">
                {todayRec?.check_in_at
                  ? todayRec.check_out_at
                    ? `Completed (${(todayRec.worked_minutes / 60).toFixed(1)}h worked)`
                    : 'Checked in — shift in progress'
                  : clock.data
                    ? 'Not checked in yet'
                    : clock.error
                      ? 'Could not load today’s attendance'
                      : 'Loading today’s attendance…'}
              </span>
              {todayRec && (
                <Badge tone={todayRec.status === 'present' || todayRec.status === 'remote' ? 'emerald' : todayRec.status === 'late' ? 'amber' : 'blue'}>
                  {todayRec.status.replace('_', ' ')}
                </Badge>
              )}
            </div>
            <div className="text-xs text-slate-500">
              {todayRec?.check_in_at ? `In: ${fmtDateTime(todayRec.check_in_at)}` : 'Shift starts at ' + (clock.data?.settings.work_start_time ?? '10:00')}
              {todayRec?.check_out_at
                ? ` · Out: ${fmtDateTime(todayRec.check_out_at)}`
                : ` · Shift ends at ${clock.data?.settings.work_end_time ?? '18:00'}`}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {clock.data && !todayRec?.check_in_at && (
              <>
                <select className="crm-select h-8" value={workMode} onChange={(e) => setWorkMode(e.target.value as AttendanceWorkMode)}>
                  {ATTENDANCE_MODES.map((m) => (
                    <option key={m} value={m} className="capitalize">
                      {m === 'office' ? 'Office' : m === 'remote' ? 'Remote' : 'Field'}
                    </option>
                  ))}
                </select>
                <input
                  className="crm-input h-8 w-44"
                  placeholder="Optional note…"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
                <button type="button" disabled={busyClock} onClick={doCheckIn} className="crm-btn-primary h-8">
                  <SignIn size={14} weight="bold" /> {busyClock ? 'Checking in…' : 'Check In'}
                </button>
              </>
            )}
            {todayRec?.check_in_at && !todayRec.check_out_at && (
              <>
                <input
                  className="crm-input h-8 w-44"
                  placeholder="Shift note…"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
                <button type="button" disabled={busyClock} onClick={doCheckOut} className="crm-btn-primary h-8">
                  <SignOut size={14} weight="bold" /> {busyClock ? 'Checking out…' : 'Check Out'}
                </button>
              </>
            )}
          </div>
        </div>
      </Section>

      {load.data?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="crm-kpi-card"><span className="crm-kpi-label">Present Days</span><div className="mt-1 crm-kpi-value">{load.data.summary.present_days}</div></div>
          <div className="crm-kpi-card"><span className="crm-kpi-label">Late Arrivals</span><div className="mt-1 crm-kpi-value">{load.data.summary.late_days}</div></div>
          <div className="crm-kpi-card"><span className="crm-kpi-label">Paid Leave</span><div className="mt-1 crm-kpi-value">{load.data.summary.paid_leave_days}</div></div>
          <div className="crm-kpi-card"><span className="crm-kpi-label">Worked Hours</span><div className="mt-1 crm-kpi-value">{load.data.summary.worked_hours}h</div></div>
          <div className="crm-kpi-card"><span className="crm-kpi-label">Overtime</span><div className="mt-1 crm-kpi-value">{Math.round((load.data.overtime.overtime_minutes / 60) * 100) / 100}h</div></div>
        </div>
      )}

      <Section title="Attendance History">
        {clock.error ? (
          <ErrorState message={clock.error} onRetry={clock.reload} />
        ) : clock.loading && !clock.data ? (
          <Loading rows={4} />
        ) : !clock.data?.records.length ? (
          <Empty title="No attendance records for this month" hint="Use Check In above when starting your workday." />
        ) : (
          <div className="overflow-x-auto -mx-4">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Mode</th>
                  <th>Check In</th>
                  <th>Check Out</th>
                  <th>Hours</th>
                  <th>Late / OT</th>
                  <th>Status</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {clock.data.records.map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono text-xs">{r.work_date}</td>
                    <td className="capitalize text-xs">{r.work_mode}</td>
                    <td className="text-xs text-slate-600">{r.check_in_at ? fmtDateTime(r.check_in_at) : '—'}</td>
                    <td className="text-xs text-slate-600">{r.check_out_at ? fmtDateTime(r.check_out_at) : '—'}</td>
                    <td className="text-xs tabular-nums">{(r.worked_minutes / 60).toFixed(1)}h</td>
                    <td className="text-xs tabular-nums text-slate-500">{r.late_minutes}m / {load.data?.overtimeByDate.get(r.work_date) ?? 0}m</td>
                    <td>
                      <Badge tone={r.status === 'present' || r.status === 'remote' ? 'emerald' : r.status === 'late' || r.status === 'incomplete' ? 'amber' : 'neutral'}>
                        {r.status.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td className="text-[11px] text-slate-500">{r.source.replace('_', ' ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {load.data && (
        <MyOvertimeSection
          key={load.data.overtime.month}
          preview={load.data.overtime}
          lastMonth={load.data.lastOvertime}
          requests={load.data.overtimeRequests}
          onOpenMonth={setMonth}
          onChanged={load.reload}
        />
      )}

      <Section title="My Correction Requests">
        {!load.data?.corrections.length ? (
          <Empty title="No correction requests" />
        ) : (
          <div className="overflow-x-auto -mx-4">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Requested Time</th>
                  <th>Reason</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {load.data.corrections.map((c) => (
                  <tr key={c.id}>
                    <td className="font-mono text-xs">{c.work_date}</td>
                    <td className="text-xs">{c.requested_check_in ?? '—'} → {c.requested_check_out ?? '—'} ({c.requested_work_mode})</td>
                    <td className="text-xs text-slate-600">{c.reason}</td>
                    <td><Badge tone={c.status === 'approved' ? 'emerald' : c.status === 'rejected' ? 'rose' : 'amber'}>{c.status.replace('_', ' ')}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <CorrectionModal
        open={corrOpen}
        onClose={() => setCorrOpen(false)}
        defaultDate={today}
        onSaved={() => {
          setCorrOpen(false);
          showToast('Attendance correction submitted', 'success');
          load.reload();
        }}
      />
    </div>
  );
};

export const HrAttendancePage: React.FC = () => {
  const { showToast } = useToast();
  const today = nepalToday();
  const [tab, setTab] = useState<'daily' | 'monthly' | 'corrections' | 'settings'>('daily');
  const [date, setDate] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [manualOpen, setManualOpen] = useState(false);

  const [yr, mo] = month.split('-').map(Number);
  const load = useHrLoad(async () => {
    const me = await hrApi.me();
    const [dash, monthly, corrections, holidays, audit, people] = await Promise.all([
      hrApi.attendanceDashboard(date),
      hrApi.attendanceSummary(yr, mo),
      hrApi.attendanceCorrections(),
      hrApi.holidays(yr),
      me.can.administer_hr ? hrApi.attendanceAudit() : Promise.resolve([]),
      me.can.administer_hr || me.can.manage_recruitment ? hrApi.people() : Promise.resolve([] as Person[]),
    ]);
    return { me, dash, monthly, corrections, holidays, audit, people };
  }, [date, month], 'attendance');

  const decideCorr = async (id: string, decision: 'approve' | 'reject') => {
    try {
      await hrApi.decideCorrection(id, { decision });
      showToast(`Correction ${decision === 'approve' ? 'approved' : 'rejected'}`, 'success');
      load.reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to process correction.', 'error');
    }
  };

  return (
    <div className="crm-page">
      <PageHeader
        title="Attendance Management"
        subtitle="Real-time portal attendance, monthly summaries, corrections, and shift rules."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {load.data?.me.can.administer_hr && (
              <button type="button" onClick={() => setManualOpen(true)} className="crm-btn-primary h-8">
                <Plus size={14} weight="bold" /> Manual Entry (Audited)
              </button>
            )}
          </div>
        }
      />

      <div className="flex gap-1 overflow-x-auto border-b border-slate-200 pb-px">
        {([
          ['daily', 'Daily Dashboard'],
          ['monthly', 'Monthly Report'],
          ['corrections', `Corrections (${load.data?.corrections.filter((c) => c.status === 'pending_manager' || c.status === 'pending_hr').length ?? 0})`],
          ['settings', 'Shift, Holidays & Audit'],
        ] as const).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`whitespace-nowrap rounded-t-md px-3 py-2 text-xs font-semibold ${
              tab === k ? 'border-b-2 border-blue-600 text-blue-700' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {load.error ? (
        <div className="crm-card"><ErrorState message={load.error} onRetry={load.reload} /></div>
      ) : load.loading && !load.data ? (
        <div className="crm-card"><Loading rows={5} /></div>
      ) : load.data && tab === 'daily' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
            <div className="crm-kpi-card"><span className="crm-kpi-label">Present</span><div className="mt-1 crm-kpi-value">{load.data.dash.counts.present}</div></div>
            <div className="crm-kpi-card"><span className="crm-kpi-label">Late</span><div className="mt-1 crm-kpi-value">{load.data.dash.counts.late}</div></div>
            <div className="crm-kpi-card"><span className="crm-kpi-label">Remote</span><div className="mt-1 crm-kpi-value">{load.data.dash.counts.remote}</div></div>
            <div className="crm-kpi-card"><span className="crm-kpi-label">On Leave</span><div className="mt-1 crm-kpi-value">{load.data.dash.counts.on_leave}</div></div>
            <div className="crm-kpi-card"><span className="crm-kpi-label">Incomplete</span><div className="mt-1 crm-kpi-value">{load.data.dash.counts.incomplete}</div></div>
            <div className="crm-kpi-card"><span className="crm-kpi-label">Absent</span><div className="mt-1 crm-kpi-value">{load.data.dash.counts.absent}</div></div>
          </div>

          <Section
            title={`Attendance for ${load.data.dash.date}${load.data.dash.holiday ? ` (${load.data.dash.holiday.name})` : load.data.dash.is_weekend ? ' (Weekend)' : ''}`}
            actions={<input type="date" className="crm-input h-7" value={date} onChange={(e) => setDate(e.target.value)} />}
          >
            <div className="overflow-x-auto -mx-4">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Department</th>
                    <th>Check In</th>
                    <th>Check Out</th>
                    <th>Hours</th>
                    <th>Status</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {load.data.dash.rows.map((r) => (
                    <tr key={r.profile_id}>
                      <td>
                        <div className="font-semibold text-slate-900">{r.full_name}</div>
                        <div className="text-[11px] text-slate-500">{r.job_title || r.email}</div>
                      </td>
                      <td className="capitalize text-xs">{r.department_code}</td>
                      <td className="text-xs text-slate-600">{r.record?.check_in_at ? fmtDateTime(r.record.check_in_at) : '—'}</td>
                      <td className="text-xs text-slate-600">{r.record?.check_out_at ? fmtDateTime(r.record.check_out_at) : '—'}</td>
                      <td className="text-xs tabular-nums">{r.record ? `${(r.record.worked_minutes / 60).toFixed(1)}h` : '—'}</td>
                      <td>
                        <Badge tone={r.effective_status === 'present' || r.effective_status === 'remote' ? 'emerald' : r.effective_status === 'late' || r.effective_status === 'incomplete' ? 'amber' : r.effective_status === 'absent' ? 'rose' : 'neutral'}>
                          {r.effective_status.replace('_', ' ')}
                        </Badge>
                      </td>
                      <td className="text-[11px] text-slate-500">{r.record?.source.replace('_', ' ') ?? (r.on_approved_leave ? 'approved leave' : 'no check-in')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </div>
      )}

      {load.data && tab === 'monthly' && (
        <Section
          title={`Monthly Summary — ${month} (${load.data.monthly.working_days} working days)`}
          actions={<input type="month" className="crm-input h-7" value={month} onChange={(e) => setMonth(e.target.value)} />}
        >
          <div className="overflow-x-auto -mx-4">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Present</th>
                  <th>Late</th>
                  <th>Remote</th>
                  <th>Paid Leave</th>
                  <th>Unpaid Leave</th>
                  <th>Absent</th>
                  <th>Worked</th>
                  <th>Overtime</th>
                </tr>
              </thead>
              <tbody>
                {load.data.monthly.rows.map((r) => (
                  <tr key={r.profile_id}>
                    <td className="font-semibold text-slate-900">{r.full_name}</td>
                    <td className="tabular-nums text-xs">{r.present_days}</td>
                    <td className="tabular-nums text-xs">{r.late_days}</td>
                    <td className="tabular-nums text-xs">{r.remote_days}</td>
                    <td className="tabular-nums text-xs">{r.paid_leave_days}</td>
                    <td className="tabular-nums text-xs">{r.unpaid_leave_days}</td>
                    <td className="tabular-nums text-xs text-rose-600">{r.absent_days}</td>
                    <td className="tabular-nums text-xs">{r.worked_hours}h</td>
                    <td className="tabular-nums text-xs">{r.overtime_hours}h</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {load.data && tab === 'corrections' && (
        <Section title="Attendance Correction Requests">
          {!load.data.corrections.length ? (
            <Empty title="No correction requests" />
          ) : (
            <div className="overflow-x-auto -mx-4">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Date</th>
                    <th>Requested</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {load.data.corrections.map((c) => (
                    <tr key={c.id}>
                      <td className="font-semibold text-slate-900">{c.employee_name}</td>
                      <td className="font-mono text-xs">{c.work_date}</td>
                      <td className="text-xs">{c.requested_check_in ?? '—'} → {c.requested_check_out ?? '—'} ({c.requested_work_mode})</td>
                      <td className="text-xs text-slate-600">{c.reason}</td>
                      <td><Badge tone={c.status === 'approved' ? 'emerald' : c.status === 'rejected' ? 'rose' : 'amber'}>{c.status.replace('_', ' ')}</Badge></td>
                      <td className="text-right">
                        {(c.status === 'pending_manager' || (c.status === 'pending_hr' && load.data!.me.can.administer_hr)) && (
                          <div className="inline-flex gap-1.5">
                            <button type="button" onClick={() => decideCorr(c.id, 'approve')} className="crm-btn-primary h-7 px-2.5 text-[11px]">Approve</button>
                            <button type="button" onClick={() => decideCorr(c.id, 'reject')} className="crm-btn-secondary h-7 px-2.5 text-[11px]">Reject</button>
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

      {load.data && tab === 'settings' && (
        <div className="space-y-4">
          <AttendanceSettingsSection settings={load.data.dash.settings} canEdit={load.data.me.can.administer_hr} onSaved={load.reload} />
          <HolidaysSection holidays={load.data.holidays} canEdit={load.data.me.can.administer_hr} onSaved={load.reload} />
          {load.data.me.can.administer_hr && (
            <Section title="Manual & Correction Audit Log">
              {!load.data.audit.length ? (
                <Empty title="No manual changes recorded" />
              ) : (
                <div className="overflow-x-auto -mx-4">
                  <table className="crm-table">
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Date</th>
                        <th>Action</th>
                        <th>Actor</th>
                        <th>Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {load.data.audit.map((a) => (
                        <tr key={a.id}>
                          <td className="text-xs text-slate-500">{fmtDateTime(a.created_at)}</td>
                          <td className="font-mono text-xs">{a.work_date}</td>
                          <td className="text-xs capitalize">{a.action.replace('_', ' ')}</td>
                          <td className="text-xs">{a.actor_email}</td>
                          <td className="text-xs text-slate-700">{a.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
          )}
        </div>
      )}

      {load.data && (
        <ManualAttendanceModal
          open={manualOpen}
          onClose={() => setManualOpen(false)}
          people={load.data.people}
          defaultDate={date}
          onSaved={() => {
            setManualOpen(false);
            showToast('Attendance recorded in audit log', 'success');
            load.reload();
          }}
        />
      )}
    </div>
  );
};

const AttendanceSettingsSection: React.FC<{
  settings: Awaited<ReturnType<typeof hrApi.attendanceSettings>>;
  canEdit: boolean;
  onSaved: () => void;
}> = ({ settings, canEdit, onSaved }) => {
  const { showToast } = useToast();
  const [start, setStart] = useState(settings.work_start_time);
  const [end, setEnd] = useState(settings.work_end_time);
  const [grace, setGrace] = useState(String(settings.grace_minutes));
  const [stdHours, setStdHours] = useState(String(settings.standard_hours));
  const [stipendHours, setStipendHours] = useState(String(settings.stipend_after_hours));
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await hrApi.saveAttendanceSettings({
        work_start_time: start,
        work_end_time: end,
        grace_minutes: Number(grace),
        standard_hours: Number(stdHours),
        stipend_after_hours: Number(stipendHours),
        weekend_days: settings.weekend_days,
        overtime_enabled: settings.overtime_enabled,
      });
      showToast('Attendance shift settings saved', 'success');
      onSaved();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Shift & Grace Settings (Nepal Time)">
      <p className="mb-3 text-xs text-slate-500">Company default. Work start, work end and the stipend limit give way to a department’s own working time once its team lead sets one.</p>
      <form onSubmit={save} className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
        <Field label="Work start"><input type="time" disabled={!canEdit} className="crm-input w-full" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Work end"><input type="time" disabled={!canEdit} className="crm-input w-full" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        <Field label="Grace (min)"><input type="number" disabled={!canEdit} min="0" max="120" className="crm-input w-full" value={grace} onChange={(e) => setGrace(e.target.value)} /></Field>
        <Field label="Standard hrs"><input type="number" disabled={!canEdit} min="1" max="16" step="0.5" className="crm-input w-full" value={stdHours} onChange={(e) => setStdHours(e.target.value)} /></Field>
        <Field label="Stipend after (hrs)"><input type="number" disabled={!canEdit} required min="1" max="16" step="0.5" className="crm-input w-full" value={stipendHours} onChange={(e) => setStipendHours(e.target.value)} /></Field>
        {canEdit && (
          <button type="submit" disabled={busy} className="crm-btn-primary h-9">{busy ? 'Saving…' : 'Save Settings'}</button>
        )}
      </form>
    </Section>
  );
};

const HolidaysSection: React.FC<{ holidays: Awaited<ReturnType<typeof hrApi.holidays>>; canEdit: boolean; onSaved: () => void }> = ({ holidays, canEdit, onSaved }) => {
  const { showToast } = useToast();
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await hrApi.saveHoliday({ name, holiday_date: date });
      setName('');
      setDate('');
      showToast('Public holiday added', 'success');
      onSaved();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add holiday.', 'error');
    }
  };
  return (
    <Section title={`Public Holidays (${holidays.length})`}>
      {canEdit && (
        <form onSubmit={add} className="mb-3 flex flex-wrap gap-2 items-end">
          <Field label="Holiday name"><input className="crm-input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Dashain" /></Field>
          <Field label="Date"><input type="date" className="crm-input" required value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <button type="submit" className="crm-btn-secondary h-9"><CalendarBlank size={14} /> Add Holiday</button>
        </form>
      )}
      {!holidays.length ? (
        <Empty title="No public holidays configured" />
      ) : (
        <div className="flex flex-wrap gap-2">
          {holidays.map((h) => (
            <span key={h.id} className="crm-badge crm-badge-neutral gap-2">
              {h.holiday_date} · {h.name}
              {canEdit && (
                <button
                  type="button"
                  onClick={async () => {
                    await hrApi.deleteHoliday(h.id);
                    onSaved();
                  }}
                  className="text-rose-600 hover:underline"
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      )}
    </Section>
  );
};

const CorrectionModal: React.FC<{ open: boolean; onClose: () => void; defaultDate: string; onSaved: () => void }> = ({ open, onClose, defaultDate, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [workDate, setWorkDate] = useState(defaultDate);
  const [inTime, setInTime] = useState('10:00');
  const [outTime, setOutTime] = useState('18:00');
  const [mode, setMode] = useState<AttendanceWorkMode>('office');
  const [reason, setReason] = useState('');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.submitCorrection({ work_date: workDate, requested_check_in: inTime, requested_check_out: outTime || null, requested_work_mode: mode, reason }));
    if (res) onSaved();
  };
  return (
    <Modal open={open} title="Request Attendance Correction" onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Work date" required error={fields.work_date}><input type="date" className="crm-input w-full" required value={workDate} onChange={(e) => setWorkDate(e.target.value)} /></Field>
          <Field label="Work mode">
            <select className="crm-select w-full" value={mode} onChange={(e) => setMode(e.target.value as AttendanceWorkMode)}>
              {ATTENDANCE_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Field>
          <Field label="Check-in time" required error={fields.requested_check_in}><input type="time" className="crm-input w-full" required value={inTime} onChange={(e) => setInTime(e.target.value)} /></Field>
          <Field label="Check-out time" error={fields.requested_check_out}><input type="time" className="crm-input w-full" value={outTime} onChange={(e) => setOutTime(e.target.value)} /></Field>
        </div>
        <Field label="Reason" required error={fields.reason}><textarea className="crm-textarea w-full" rows={2} required value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Submitting…' : 'Submit'}</button>
        </div>
      </form>
    </Modal>
  );
};

const ManualAttendanceModal: React.FC<{ open: boolean; onClose: () => void; people: Person[]; defaultDate: string; onSaved: () => void }> = ({ open, onClose, people, defaultDate, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [profileId, setProfileId] = useState(people[0]?.id ?? '');
  const [workDate, setWorkDate] = useState(defaultDate);
  const [inTime, setInTime] = useState('10:00');
  const [outTime, setOutTime] = useState('18:00');
  const [mode, setMode] = useState<AttendanceWorkMode>('office');
  const [reason, setReason] = useState('');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.manualAttendance({ profile_id: profileId, work_date: workDate, check_in_time: inTime || null, check_out_time: outTime || null, work_mode: mode, reason }));
    if (res) onSaved();
  };
  return (
    <Modal open={open} title="Manual Attendance Entry (HR Admin)" onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Employee" required error={fields.profile_id}>
          <select className="crm-select w-full" required value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            <option value="">Select employee</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Work date" required error={fields.work_date}><input type="date" className="crm-input w-full" required value={workDate} onChange={(e) => setWorkDate(e.target.value)} /></Field>
          <Field label="Mode">
            <select className="crm-select w-full" value={mode} onChange={(e) => setMode(e.target.value as AttendanceWorkMode)}>
              {ATTENDANCE_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Field>
          <Field label="Check-in"><input type="time" className="crm-input w-full" value={inTime} onChange={(e) => setInTime(e.target.value)} /></Field>
          <Field label="Check-out"><input type="time" className="crm-input w-full" value={outTime} onChange={(e) => setOutTime(e.target.value)} /></Field>
        </div>
        <Field label="Audit reason" required error={fields.reason}><textarea className="crm-textarea w-full" rows={2} required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Required for audit log" /></Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Record Attendance'}</button>
        </div>
      </form>
    </Modal>
  );
};
