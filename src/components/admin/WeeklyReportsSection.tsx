import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CaretLeft,
  CaretRight,
  CheckCircle,
  ClipboardText,
  ClockCountdown,
  Eye,
  X,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { crmStore } from '../../lib/crmStore';
import { formatKathmanduDateTime } from '../../lib/formatters';
import { departmentDisplayName, normalizeDepartmentCode, resolveOrgRole } from '../../lib/rbac';
import { currentWeekStart, formatWeekRange, shiftWeek } from '../../lib/weeklyReportWeek';
import type { DepartmentCode, WeeklyReport, WeeklyReportStatusRow } from '../../types/crm';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

type ReportDepartment = Exclude<DepartmentCode, 'admin'>;

const PAST_PAGE_SIZE = 8;

/** "VALIDATION: Summarise…" → "Summarise…" */
function readableError(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : '';
  return message.replace(/^[A-Z_]+:\s*/, '') || fallback;
}

// ---------------------------------------------------------------------------
// Report detail modal (read-only)
// ---------------------------------------------------------------------------

export const WeeklyReportModal: React.FC<{ report: WeeklyReport; onClose: () => void }> = ({
  report,
  onClose,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sections: Array<{ label: string; value: string; accent: string }> = [
    { label: 'Work completed', value: report.work_completed, accent: 'border-emerald-400' },
    { label: 'Pending or blocked', value: report.pending_items, accent: 'border-amber-400' },
    { label: 'Comments', value: report.comments, accent: 'border-blue-400' },
  ];

  return (
    <div className="crm-modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="weekly-report-title"
        className="crm-modal max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <div className="min-w-0">
            <h3 id="weekly-report-title" className="text-sm font-semibold text-slate-900">
              {departmentDisplayName(report.department_code)} · Weekly Report
            </h3>
            <p className="text-[11px] text-slate-500">{formatWeekRange(report.week_start)}</p>
          </div>
          <button type="button" onClick={onClose} className="crm-icon-btn" aria-label="Close report">
            <X weight="bold" size={16} />
          </button>
        </div>
        <div className="crm-modal-body space-y-4">
          <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
            <div>
              <dt className="crm-kpi-label">Department</dt>
              <dd className="mt-1 font-semibold text-slate-900">
                {departmentDisplayName(report.department_code)}
              </dd>
            </div>
            <div>
              <dt className="crm-kpi-label">Team Lead</dt>
              <dd className="mt-1 font-semibold text-slate-900">{report.team_lead_name}</dd>
            </div>
            <div>
              <dt className="crm-kpi-label">Submitted</dt>
              <dd className="mt-1 font-mono text-[11px] tabular-nums text-slate-700">
                {formatKathmanduDateTime(report.submitted_at)}
              </dd>
            </div>
          </dl>
          {sections.map((s) => (
            <section key={s.label} className={`border-l-2 pl-3 ${s.accent}`}>
              <h4 className="crm-kpi-label">{s.label}</h4>
              <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-slate-700">
                {s.value.trim() || <span className="italic text-slate-400">Nothing noted</span>}
              </p>
            </section>
          ))}
        </div>
        <div className="crm-modal-footer">
          <button type="button" onClick={onClose} className="crm-btn-secondary h-8">
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Past reports table (shared by both roles)
// ---------------------------------------------------------------------------

const PastReportsTable: React.FC<{
  reports: WeeklyReport[];
  showDepartment: boolean;
  onView: (report: WeeklyReport) => void;
}> = ({ reports, showDepartment, onView }) => {
  const [visible, setVisible] = useState(PAST_PAGE_SIZE);
  if (reports.length === 0) {
    return <div className="p-6 text-center text-xs text-slate-500">No past reports yet.</div>;
  }
  return (
    <>
      <div className="overflow-x-auto">
        <table className="crm-table">
          <thead>
            <tr>
              <th>Week</th>
              {showDepartment && <th>Department</th>}
              <th className="hidden sm:table-cell">Team Lead</th>
              <th className="hidden md:table-cell">Submitted</th>
              <th className="text-right">Report</th>
            </tr>
          </thead>
          <tbody>
            {reports.slice(0, visible).map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap text-xs font-medium text-slate-900">
                  {formatWeekRange(r.week_start)}
                </td>
                {showDepartment && (
                  <td>
                    <span className="crm-badge crm-badge-neutral">
                      {departmentDisplayName(r.department_code)}
                    </span>
                  </td>
                )}
                <td className="hidden text-xs text-slate-700 sm:table-cell">{r.team_lead_name}</td>
                <td className="hidden font-mono text-[11px] tabular-nums text-slate-500 md:table-cell">
                  {formatKathmanduDateTime(r.submitted_at)}
                </td>
                <td className="text-right">
                  <button
                    type="button"
                    onClick={() => onView(r)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
                  >
                    <Eye aria-hidden="true" size={14} /> View
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {reports.length > visible && (
        <div className="border-t border-slate-100 p-3 text-center">
          <button
            type="button"
            onClick={() => setVisible((v) => v + PAST_PAGE_SIZE)}
            className="crm-btn-ghost h-8"
          >
            Show older reports ({reports.length - visible} more)
          </button>
        </div>
      )}
    </>
  );
};

// ---------------------------------------------------------------------------
// Admin view: who has submitted, plus every past report
// ---------------------------------------------------------------------------

const AdminWeeklyReports: React.FC = () => {
  const { showToast } = useToast();
  const thisWeek = currentWeekStart();
  const [week, setWeek] = useState(thisWeek);
  const [rows, setRows] = usePageState<WeeklyReportStatusRow[]>(`weekly-reports:rows:${week}`, []);
  const [history, setHistory] = usePageState<WeeklyReport[]>('weekly-reports:history', []);
  const [departmentFilter, setDepartmentFilter] = useState<'all' | ReportDepartment>('all');
  const [loading, setLoading] = usePageLoading(`weekly-reports:rows:${week}`);
  const [viewing, setViewing] = useState<WeeklyReport | null>(null);

  const load = useCallback(async () => {
    try {
      const [status, all] = await Promise.all([
        crmStore.getWeeklyReportStatus(week),
        crmStore.getWeeklyReports(),
      ]);
      setRows(status);
      setHistory(all);
    } catch (err) {
      showToast(readableError(err, 'Failed to load weekly reports'), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast, week, setRows, setHistory, setLoading]);

  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener('crm-data-updated', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('crm-data-updated', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [load]);

  const submittedCount = rows.filter((r) => r.report).length;
  const pastReports = useMemo(
    () =>
      history.filter(
        (r) =>
          r.week_start < thisWeek &&
          (departmentFilter === 'all' || r.department_code === departmentFilter)
      ),
    [departmentFilter, history, thisWeek]
  );

  return (
    <div className="crm-card overflow-hidden">
      <div className="crm-section-header flex-wrap gap-3">
        <div>
          <h2 className="crm-section-title">Weekly Reports</h2>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Each department's Team Lead submits one report per week (Sunday–Saturday).
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setWeek((w) => shiftWeek(w, -1))}
            className="crm-icon-btn"
            aria-label="Previous week"
          >
            <CaretLeft weight="bold" size={14} />
          </button>
          <span className="min-w-[10.5rem] text-center text-xs font-semibold text-slate-800">
            {formatWeekRange(week)}
          </span>
          <button
            type="button"
            onClick={() => setWeek((w) => shiftWeek(w, 1))}
            disabled={week >= thisWeek}
            className="crm-icon-btn disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Next week"
          >
            <CaretRight weight="bold" size={14} />
          </button>
          {week !== thisWeek && (
            <button type="button" onClick={() => setWeek(thisWeek)} className="crm-btn-ghost h-8">
              This week
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5 text-xs">
        <span className="font-semibold text-slate-900">
          {submittedCount} of {rows.length} submitted
        </span>
        {rows.length > submittedCount && (
          <span className="crm-badge crm-badge-amber">{rows.length - submittedCount} pending</span>
        )}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="crm-skeleton h-24" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
          {rows.map((row) => (
            <div
              key={row.department_code}
              className={`flex flex-col rounded-lg border p-3 ${
                row.report ? 'border-emerald-200 bg-emerald-50/40' : 'border-amber-200 bg-amber-50/40'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900">{row.department_name}</span>
                {row.report ? (
                  <span className="crm-badge crm-badge-emerald inline-flex items-center gap-1">
                    <CheckCircle aria-hidden="true" weight="fill" size={11} /> Submitted
                  </span>
                ) : (
                  <span className="crm-badge crm-badge-amber inline-flex items-center gap-1">
                    <ClockCountdown aria-hidden="true" weight="fill" size={11} /> Pending
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-[11px] text-slate-600">
                {row.report?.team_lead_name || row.team_lead_name || (
                  <span className="italic text-slate-400">No Team Lead assigned</span>
                )}
              </p>
              <div className="mt-auto pt-2">
                {row.report ? (
                  <button
                    type="button"
                    onClick={() => setViewing(row.report)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
                  >
                    <Eye aria-hidden="true" size={14} /> View report
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-500">Not submitted yet</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-2.5">
        <h3 className="text-xs font-semibold text-slate-900">Past reports</h3>
        <label className="flex items-center gap-2 text-[11px] text-slate-500">
          <span className="sr-only sm:not-sr-only">Department</span>
          <select
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value as 'all' | ReportDepartment)}
            className="crm-select h-8 w-auto text-xs"
          >
            <option value="all">All departments</option>
            {rows.map((r) => (
              <option key={r.department_code} value={r.department_code}>
                {r.department_name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <PastReportsTable reports={pastReports} showDepartment onView={setViewing} />

      {viewing && <WeeklyReportModal report={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Team Lead view: submit for own department, see own history
// ---------------------------------------------------------------------------

const EMPTY_FORM = { work_completed: '', pending_items: '', comments: '' };

const TeamLeadWeeklyReports: React.FC<{ department: ReportDepartment; teamLeadName: string }> = ({
  department,
  teamLeadName,
}) => {
  const { showToast } = useToast();
  const thisWeek = currentWeekStart();
  const lastWeek = shiftWeek(thisWeek, -1);
  const [reports, setReports] = useState<WeeklyReport[]>([]);
  const [week, setWeek] = useState(thisWeek);
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [viewing, setViewing] = useState<WeeklyReport | null>(null);

  const load = useCallback(async () => {
    try {
      setReports(await crmStore.getWeeklyReports({ department }));
    } catch (err) {
      showToast(readableError(err, 'Failed to load weekly reports'), 'error');
    } finally {
      setLoading(false);
    }
  }, [department, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const existing = reports.find((r) => r.week_start === week) ?? null;

  // Load the saved report into the form whenever the chosen week changes.
  useEffect(() => {
    setForm(
      existing
        ? {
            work_completed: existing.work_completed,
            pending_items: existing.pending_items,
            comments: existing.comments,
          }
        : EMPTY_FORM
    );
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [week, existing?.id, existing?.updated_at]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.work_completed.trim().length < 10) {
      setError('Summarise the work completed (at least 10 characters).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await crmStore.submitWeeklyReport({ week_start: week, ...form });
      showToast(existing ? 'Weekly report updated' : 'Weekly report submitted', 'success');
      await load();
    } catch (err) {
      setError(readableError(err, 'Failed to submit the weekly report'));
    } finally {
      setSaving(false);
    }
  };

  const thisWeekReport = reports.find((r) => r.week_start === thisWeek);
  const pastReports = reports.filter((r) => r.week_start < thisWeek);
  const fieldId = (name: string) => `weekly-report-${name}`;

  return (
    <div className="crm-card overflow-hidden">
      <div className="crm-section-header flex-wrap gap-3">
        <div>
          <h2 className="crm-section-title">Weekly Report</h2>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Submit your department's report each week. You can revise it until the following week ends.
          </p>
        </div>
        {!loading &&
          (thisWeekReport ? (
            <span className="crm-badge crm-badge-emerald inline-flex items-center gap-1">
              <CheckCircle aria-hidden="true" weight="fill" size={11} /> This week submitted
            </span>
          ) : (
            <span className="crm-badge crm-badge-amber inline-flex items-center gap-1">
              <ClockCountdown aria-hidden="true" weight="fill" size={11} /> This week pending
            </span>
          ))}
      </div>

      <form onSubmit={submit} className="space-y-3 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <span className="crm-label">Department</span>
            <div className="crm-input flex items-center bg-slate-50 text-slate-700">
              {departmentDisplayName(department)}
            </div>
          </div>
          <div>
            <span className="crm-label">Team Lead</span>
            <div className="crm-input flex items-center truncate bg-slate-50 text-slate-700">
              {teamLeadName}
            </div>
          </div>
          <div>
            <label htmlFor={fieldId('week')} className="crm-label">
              Week
            </label>
            <select
              id={fieldId('week')}
              value={week}
              onChange={(e) => setWeek(e.target.value)}
              className="crm-select"
            >
              <option value={thisWeek}>This week · {formatWeekRange(thisWeek)}</option>
              <option value={lastWeek}>Last week · {formatWeekRange(lastWeek)}</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor={fieldId('done')} className="crm-label">
            Work completed <span className="text-rose-500">*</span>
          </label>
          <textarea
            id={fieldId('done')}
            rows={4}
            maxLength={4000}
            value={form.work_completed}
            onChange={(e) => setForm((f) => ({ ...f, work_completed: e.target.value }))}
            placeholder="What did the team finish this week?"
            className="crm-textarea"
          />
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label htmlFor={fieldId('pending')} className="crm-label">
              Pending or blocked items
            </label>
            <textarea
              id={fieldId('pending')}
              rows={3}
              maxLength={4000}
              value={form.pending_items}
              onChange={(e) => setForm((f) => ({ ...f, pending_items: e.target.value }))}
              placeholder="Carry-overs, blockers, and what's needed to clear them"
              className="crm-textarea"
            />
          </div>
          <div>
            <label htmlFor={fieldId('comments')} className="crm-label">
              Comments
            </label>
            <textarea
              id={fieldId('comments')}
              rows={3}
              maxLength={4000}
              value={form.comments}
              onChange={(e) => setForm((f) => ({ ...f, comments: e.target.value }))}
              placeholder="Anything else the Admin should know"
              className="crm-textarea"
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs font-medium text-rose-600">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3">
          {existing && (
            <span className="text-[11px] text-slate-500">
              Last submitted {formatKathmanduDateTime(existing.submitted_at)}
            </span>
          )}
          <button type="submit" disabled={saving} className="crm-btn-primary h-9">
            <ClipboardText aria-hidden="true" size={14} />
            <span>{saving ? 'Saving…' : existing ? 'Update report' : 'Submit report'}</span>
          </button>
        </div>
      </form>

      <div className="border-t border-slate-100 px-4 py-2.5">
        <h3 className="text-xs font-semibold text-slate-900">Past reports</h3>
      </div>
      <PastReportsTable reports={pastReports} showDepartment={false} onView={setViewing} />

      {viewing && <WeeklyReportModal report={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Entry point: picks the view for the signed-in role
// ---------------------------------------------------------------------------

export const WeeklyReportsSection: React.FC = () => {
  const { profile } = useAuth();
  const orgRole = resolveOrgRole(profile);
  if (orgRole === 'admin') return <AdminWeeklyReports />;
  const dept = normalizeDepartmentCode(profile?.department_code ?? profile?.role);
  if (orgRole === 'team_lead' && dept !== 'admin' && profile) {
    return (
      <TeamLeadWeeklyReports
        department={dept}
        teamLeadName={profile.full_name || profile.email}
      />
    );
  }
  return null;
};

export default WeeklyReportsSection;
