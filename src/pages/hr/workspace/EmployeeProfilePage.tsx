import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, DownloadSimple, Eye, LockKey, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { useToast } from '@/context/ToastContext';
import {
  base64ToBlobUrl,
  EMPLOYMENT_STATUSES,
  EMPLOYMENT_STATUS_LABELS,
  EMPLOYMENT_TYPES,
  EMPLOYMENT_TYPE_LABELS,
  fileToUpload,
  hrApi,
  PROBATION_STATUSES,
  SENSITIVE_FIELDS,
  WORK_ARRANGEMENTS,
  type Designation,
  type OrgDepartment,
  type Person,
  type SensitiveField,
} from '@/lib/hrms/api';
import { Badge, Empty, ErrorState, Field, FormError, KeyValue, Loading, Modal, PageHeader, Section, fmtDate, fmtDateTime, fmtMoney, useHrLoad, useSubmit } from '../recruitment/ui';

type TabId =
  | 'overview'
  | 'personal'
  | 'employment'
  | 'documents'
  | 'attendance'
  | 'leave'
  | 'payroll'
  | 'performance'
  | 'goals'
  | 'training'
  | 'history';

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'personal', label: 'Personal Information' },
  { id: 'employment', label: 'Employment Details' },
  { id: 'documents', label: 'Documents' },
  { id: 'attendance', label: 'Attendance' },
  { id: 'leave', label: 'Leave History' },
  { id: 'payroll', label: 'Salary & Payroll' },
  { id: 'performance', label: 'Performance' },
  { id: 'goals', label: 'Goals & KPIs' },
  { id: 'training', label: 'Training & Certifications' },
  { id: 'history', label: 'Activity History' },
];

const SENSITIVE_LABELS: Record<SensitiveField, string> = {
  citizenship_no: 'Citizenship number',
  citizenship_issue_district: 'Issuing district',
  citizenship_issue_date: 'Issue date',
  pan_no: 'PAN number',
  bank_name: 'Bank name',
  bank_branch: 'Bank branch',
  bank_account_name: 'Account holder name',
  bank_account_no: 'Bank account number',
};

export const EmployeeProfilePage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { showToast } = useToast();
  const [tab, setTab] = useState<TabId>('overview');

  const load = useHrLoad(async () => {
    if (!id) throw new Error('Missing employee ID');
    const detail = await hrApi.employee(id);
    const [depts, desigs, people] = detail.can.edit_profile
      ? await Promise.all([hrApi.departments(), hrApi.designations(), hrApi.people()])
      : [[], [], []];
    return { detail, depts, desigs, people };
  }, [id]);

  // Modal states
  const [editEmpOpen, setEditEmpOpen] = useState(false);
  const [revealOpen, setRevealOpen] = useState(false);
  const [revealed, setRevealed] = useState<Record<SensitiveField, string | null> | null>(null);
  const [editSensitiveOpen, setEditSensitiveOpen] = useState(false);
  const [uploadDocOpen, setUploadDocOpen] = useState(false);
  const [salaryOpen, setSalaryOpen] = useState(false);
  const [trainingOpen, setTrainingOpen] = useState(false);

  if (load.error) {
    return (
      <div className="crm-page">
        <div className="crm-card">
          <ErrorState message={load.error} onRetry={load.reload} />
        </div>
      </div>
    );
  }
  if (load.loading && !load.data) {
    return (
      <div className="crm-page">
        <div className="crm-card">
          <Loading rows={6} />
        </div>
      </div>
    );
  }
  if (!load.data) return null;

  const { detail, depts, desigs, people } = load.data;
  const { profile, record } = detail;

  const openDoc = async (doc: { id: string; source: 'employee' | 'onboarding' }) => {
    try {
      const res = doc.source === 'onboarding' ? await hrApi.onboardingDocumentLink(doc.id) : await hrApi.employeeDocumentLink(doc.id);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to open document.', 'error');
    }
  };

  const downloadPayslip = async (payslipId: string) => {
    try {
      const res = await hrApi.payslipPdf(payslipId);
      if (res.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      } else if (res.data) {
        const url = base64ToBlobUrl(res.data, 'application/pdf');
        const a = document.createElement('a');
        a.href = url;
        a.download = res.file_name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load payslip.', 'error');
    }
  };

  return (
    <div className="crm-page">
      <PageHeader
        showTitle
        title={profile.full_name}
        subtitle={`${record.employee_code} · ${detail.designation?.name || profile.job_title || 'Employee'} · ${detail.department?.name || profile.department_code}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/hr/directory" className="crm-btn-secondary h-8">
              <ArrowLeft size={14} weight="bold" /> Directory
            </Link>
            {detail.can.edit_profile && (
              <button type="button" onClick={() => setEditEmpOpen(true)} className="crm-btn-primary h-8">
                <PencilSimple size={14} weight="bold" /> Edit Employee
              </button>
            )}
          </div>
        }
      />

      <div className="flex gap-1 overflow-x-auto border-b border-slate-200 pb-px">
        {TABS.filter((t) => {
          if (t.id === 'payroll' && !detail.payroll) return false;
          if (t.id === 'performance' && !detail.performance) return false;
          return true;
        }).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`whitespace-nowrap rounded-t-md px-3 py-2 text-xs font-semibold transition-colors ${
              tab === t.id ? 'border-b-2 border-blue-600 text-blue-700' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="crm-kpi-card">
              <span className="crm-kpi-label">Employment Status</span>
              <div className="mt-2 text-sm font-bold text-slate-900">
                {EMPLOYMENT_STATUS_LABELS[record.employment_status] ?? record.employment_status}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 capitalize">
                {EMPLOYMENT_TYPE_LABELS[record.employment_type] ?? record.employment_type}
              </div>
            </div>
            <div className="crm-kpi-card">
              <span className="crm-kpi-label">Attendance ({detail.attendance.month_summary.month})</span>
              <div className="mt-2 crm-kpi-value">{detail.attendance.month_summary.present + detail.attendance.month_summary.late + detail.attendance.month_summary.remote}d</div>
              <div className="mt-1 text-[11px] text-slate-500">
                {detail.attendance.month_summary.total_hours} hrs · {detail.attendance.month_summary.overtime_hours}h OT
              </div>
            </div>
            <div className="crm-kpi-card">
              <span className="crm-kpi-label">Annual Leave Balance</span>
              <div className="mt-2 crm-kpi-value">
                {detail.leave.balances.find((b) => b.code === 'annual')?.remaining ?? '—'}d
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Used {detail.leave.balances.find((b) => b.code === 'annual')?.used ?? 0}d this year
              </div>
            </div>
            <div className="crm-kpi-card">
              <span className="crm-kpi-label">Active Goals</span>
              <div className="mt-2 crm-kpi-value">{detail.goals.filter((g) => g.status !== 'cancelled').length}</div>
              <div className="mt-1 text-[11px] text-slate-500">
                {detail.goals.filter((g) => g.status === 'completed').length} completed
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Section title="Organizational Placement">
              <dl className="grid grid-cols-2 gap-4">
                <KeyValue label="Work Email">{profile.email}</KeyValue>
                <KeyValue label="Phone">{profile.phone || record.personal?.personal_phone || '—'}</KeyValue>
                <KeyValue label="Department">{detail.department?.name || profile.department_code}</KeyValue>
                <KeyValue label="Designation">{detail.designation?.name || profile.job_title || '—'}</KeyValue>
                <KeyValue label="Reporting Manager">
                  {detail.manager ? (
                    <Link to={`/hr/directory/${detail.manager.id}`} className="text-blue-600 hover:underline">
                      {detail.manager.full_name}
                    </Link>
                  ) : (
                    '—'
                  )}
                </KeyValue>
                <KeyValue label="Joining Date">{fmtDate(profile.joined_on)}</KeyValue>
                <KeyValue label="Probation">{record.probation_status.replace('_', ' ')}</KeyValue>
                <KeyValue label="Work Location">{record.work_location || '—'}</KeyValue>
              </dl>
            </Section>

            <Section title={`Direct Reports (${detail.direct_reports.length})`}>
              {detail.direct_reports.length === 0 ? (
                <Empty title="No direct reports" />
              ) : (
                <div className="divide-y divide-slate-100">
                  {detail.direct_reports.map((r) => (
                    <div key={r.id} className="flex items-center justify-between py-2">
                      <div>
                        <Link to={`/hr/directory/${r.id}`} className="text-xs font-semibold text-slate-900 hover:text-blue-600">
                          {r.full_name}
                        </Link>
                        <div className="text-[11px] text-slate-500">{r.job_title || r.email}</div>
                      </div>
                      <Link to={`/hr/directory/${r.id}`} className="text-[11px] font-medium text-blue-600 hover:underline">
                        View
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </Section>
          </div>
        </div>
      )}

      {tab === 'personal' && (
        <div className="space-y-4">
          <Section title="Personal & Emergency Contact Details">
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <KeyValue label="Date of birth">{fmtDate(record.personal?.date_of_birth)}</KeyValue>
              <KeyValue label="Gender">{record.personal?.gender || '—'}</KeyValue>
              <KeyValue label="Marital status">{record.marital_status}</KeyValue>
              <KeyValue label="Personal phone">{record.personal?.personal_phone || profile.phone || '—'}</KeyValue>
              <KeyValue label="Permanent address">{record.personal?.permanent_address || '—'}</KeyValue>
              <KeyValue label="Current address">{record.personal?.current_address || '—'}</KeyValue>
              <KeyValue label="Emergency contact">{record.personal?.emergency_contact_name || '—'}</KeyValue>
              <KeyValue label="Relationship">{record.personal?.emergency_contact_relation || '—'}</KeyValue>
              <KeyValue label="Emergency phone">{record.personal?.emergency_contact_phone || '—'}</KeyValue>
            </dl>
          </Section>

          <Section
            title="Restricted Identity & Banking Records"
            actions={
              <div className="flex items-center gap-2">
                {detail.can.reveal_sensitive && detail.sensitive_provided && !revealed && (
                  <button type="button" onClick={() => setRevealOpen(true)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                    <LockKey size={12} weight="bold" /> Reveal (Logged)
                  </button>
                )}
                {detail.can.edit_profile && (
                  <button type="button" onClick={() => setEditSensitiveOpen(true)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                    <PencilSimple size={12} weight="bold" /> Edit Identity / Bank
                  </button>
                )}
              </div>
            }
          >
            {!detail.sensitive ? (
              <Empty title="Restricted" hint="Only HR administrators, Finance, or the employee can view masked identity/banking records." />
            ) : (
              <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {SENSITIVE_FIELDS.map((k) => (
                  <KeyValue key={k} label={SENSITIVE_LABELS[k]}>
                    <span className="font-mono">{(revealed ? revealed[k] : detail.sensitive![k]) || '—'}</span>
                  </KeyValue>
                ))}
              </dl>
            )}
          </Section>
        </div>
      )}

      {tab === 'employment' && (
        <Section
          title="Employment & Statutory Details"
          actions={
            detail.can.edit_profile ? (
              <button type="button" onClick={() => setEditEmpOpen(true)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                <PencilSimple size={12} weight="bold" /> Edit Employment
              </button>
            ) : null
          }
        >
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <KeyValue label="Employee ID">{record.employee_code}</KeyValue>
            <KeyValue label="CRM Workspace">{profile.department_code}</KeyValue>
            <KeyValue label="Org Department">{detail.department?.name || '—'}</KeyValue>
            <KeyValue label="Designation">{detail.designation?.name || profile.job_title || '—'}</KeyValue>
            <KeyValue label="Reporting Level">{detail.designation?.reporting_level?.replace('_', ' ') || '—'}</KeyValue>
            <KeyValue label="Reporting Manager">{detail.manager?.full_name || '—'}</KeyValue>
            <KeyValue label="Employment Type">{EMPLOYMENT_TYPE_LABELS[record.employment_type] ?? record.employment_type}</KeyValue>
            <KeyValue label="Employment Status">{EMPLOYMENT_STATUS_LABELS[record.employment_status] ?? record.employment_status}</KeyValue>
            <KeyValue label="Joining Date">{fmtDate(profile.joined_on)}</KeyValue>
            <KeyValue label="Probation Status">{record.probation_status.replace('_', ' ')}</KeyValue>
            <KeyValue label="Probation End Date">{fmtDate(record.probation_end_date)}</KeyValue>
            <KeyValue label="Work Arrangement">{record.work_arrangement || '—'}</KeyValue>
            <KeyValue label="Work Location">{record.work_location || '—'}</KeyValue>
            <KeyValue label="SSF Enrolled">{record.ssf_enrolled ? 'Yes' : 'No'}</KeyValue>
            <KeyValue label="SSF Number">{record.ssf_number || '—'}</KeyValue>
          </dl>
        </Section>
      )}

      {tab === 'documents' && (
        <Section
          title={`Employee Documents (${detail.documents.length})`}
          actions={
            detail.can.manage_documents ? (
              <button type="button" onClick={() => setUploadDocOpen(true)} className="crm-btn-primary h-7 px-2.5 text-[11px]">
                <Plus size={12} weight="bold" /> Upload Document
              </button>
            ) : null
          }
        >
          {detail.documents.length === 0 ? (
            <Empty title="No documents uploaded" hint="Documents verified during onboarding or uploaded by HR appear here." />
          ) : (
            <div className="overflow-x-auto -mx-4">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Source</th>
                    <th>Access</th>
                    <th>Uploaded</th>
                    <th className="text-right">File</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.documents.map((d) => (
                    <tr key={`${d.source}-${d.id}`}>
                      <td>
                        <div className="font-semibold text-slate-900">{d.title}</div>
                        <div className="text-[11px] text-slate-500">{d.file_name}</div>
                      </td>
                      <td className="capitalize text-xs text-slate-600">{d.source}</td>
                      <td>
                        <Badge tone={d.sensitive ? 'rose' : 'neutral'}>{d.sensitive ? 'Sensitive (HR Admin)' : 'Standard'}</Badge>
                      </td>
                      <td className="text-xs text-slate-500">{fmtDateTime(d.uploaded_at)}</td>
                      <td className="text-right">
                        <button type="button" onClick={() => openDoc(d)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                          <Eye size={12} /> Open
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {tab === 'attendance' && (
        <Section title={`Attendance Records (Month ${detail.attendance.month_summary.month})`}>
          <div className="mb-4 grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
            <div className="rounded-lg border border-slate-200 p-2.5">
              <div className="text-slate-400">Present</div>
              <div className="mt-1 font-bold text-slate-900">{detail.attendance.month_summary.present}</div>
            </div>
            <div className="rounded-lg border border-slate-200 p-2.5">
              <div className="text-slate-400">Late</div>
              <div className="mt-1 font-bold text-amber-700">{detail.attendance.month_summary.late}</div>
            </div>
            <div className="rounded-lg border border-slate-200 p-2.5">
              <div className="text-slate-400">Remote</div>
              <div className="mt-1 font-bold text-blue-700">{detail.attendance.month_summary.remote}</div>
            </div>
            <div className="rounded-lg border border-slate-200 p-2.5">
              <div className="text-slate-400">On Leave</div>
              <div className="mt-1 font-bold text-slate-700">{detail.attendance.month_summary.on_leave}</div>
            </div>
            <div className="rounded-lg border border-slate-200 p-2.5">
              <div className="text-slate-400">Total / OT Hours</div>
              <div className="mt-1 font-bold text-slate-900">{detail.attendance.month_summary.total_hours}h / {detail.attendance.month_summary.overtime_hours}h</div>
            </div>
          </div>
          {detail.attendance.recent.length === 0 ? (
            <Empty title="No attendance entries recorded yet" />
          ) : (
            <div className="overflow-x-auto -mx-4">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Mode</th>
                    <th>Worked</th>
                    <th>Late / OT</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.attendance.recent.map((a) => (
                    <tr key={a.id}>
                      <td className="font-mono text-xs">{a.work_date}</td>
                      <td>
                        <Badge tone={a.status === 'present' || a.status === 'remote' ? 'emerald' : a.status === 'late' || a.status === 'half_day' ? 'amber' : 'neutral'}>
                          {a.status.replace('_', ' ')}
                        </Badge>
                      </td>
                      <td className="capitalize text-xs">{a.work_mode}</td>
                      <td className="text-xs tabular-nums">{(a.worked_minutes / 60).toFixed(1)}h</td>
                      <td className="text-xs tabular-nums text-slate-500">
                        {a.late_minutes}m / {a.overtime_minutes}m
                      </td>
                      <td className="text-[11px] text-slate-500">{a.source.replace('_', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {tab === 'leave' && (
        <div className="space-y-4">
          <Section title="Leave Entitlement & Balances">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {detail.leave.balances.map((b) => (
                <div key={b.leave_type_id} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">{b.name}</span>
                    <Badge tone={b.is_paid ? 'emerald' : 'neutral'}>{b.is_paid ? 'Paid' : 'Unpaid'}</Badge>
                  </div>
                  <div className="mt-2 text-lg font-bold text-slate-900 tabular-nums">{b.remaining}d left</div>
                  <div className="text-[11px] text-slate-500">
                    Allotted {b.allotted}d + Carry {b.carried_forward}d · Used {b.used}d
                  </div>
                </div>
              ))}
            </div>
          </Section>

          <Section title="Leave History">
            {detail.leave.requests.length === 0 ? (
              <Empty title="No leave requests on record" />
            ) : (
              <div className="overflow-x-auto -mx-4">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th>Dates</th>
                      <th>Reason</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.leave.requests.map((r) => (
                      <tr key={r.id}>
                        <td className="font-semibold text-slate-900">{r.leave_type_name}</td>
                        <td className="font-mono text-xs">{r.start_date} → {r.end_date} ({r.working_days ?? r.days}d)</td>
                        <td className="text-xs text-slate-600">{r.reason}</td>
                        <td>
                          <Badge tone={r.status === 'approved' ? 'emerald' : r.status === 'rejected' ? 'rose' : r.status === 'pending' ? 'amber' : 'neutral'}>
                            {r.status}
                          </Badge>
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

      {tab === 'payroll' && detail.payroll && (
        <div className="space-y-4">
          <Section
            title="Current Salary Structure"
            actions={
              detail.can.edit_salary ? (
                <button type="button" onClick={() => setSalaryOpen(true)} className="crm-btn-primary h-7 px-2.5 text-[11px]">
                  <PencilSimple size={12} weight="bold" /> {detail.payroll.current_salary ? 'Revise Salary' : 'Set Salary'}
                </button>
              ) : null
            }
          >
            {!detail.payroll.current_salary ? (
              <Empty title="No salary structure configured" hint="Set a salary structure before including this employee in monthly payroll runs." />
            ) : (
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <KeyValue label="Effective From">{fmtDate(detail.payroll.current_salary.effective_from)}</KeyValue>
                <KeyValue label="Basic Salary">{fmtMoney(Number(detail.payroll.current_salary.basic_salary), detail.payroll.current_salary.currency)}</KeyValue>
                <KeyValue label="House Rent Allowance">{fmtMoney(Number(detail.payroll.current_salary.house_rent_allowance), detail.payroll.current_salary.currency)}</KeyValue>
                <KeyValue label="Transport Allowance">{fmtMoney(Number(detail.payroll.current_salary.transport_allowance), detail.payroll.current_salary.currency)}</KeyValue>
              </dl>
            )}
          </Section>

          <Section title={`Payslips (${detail.payroll.payslips.length})`}>
            {detail.payroll.payslips.length === 0 ? (
              <Empty title="No payslips generated yet" />
            ) : (
              <div className="overflow-x-auto -mx-4">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Period</th>
                      <th>Gross</th>
                      <th>SSF / Tax / Ded</th>
                      <th>Net Pay</th>
                      <th>Status</th>
                      <th className="text-right">PDF</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.payroll.payslips.map((s) => (
                      <tr key={s.id}>
                        <td className="font-mono text-xs">{s.payslip_code}</td>
                        <td className="text-xs font-medium">{s.year}-{String(s.month).padStart(2, '0')}</td>
                        <td className="text-xs tabular-nums">{fmtMoney(Number(s.gross_salary), s.currency)}</td>
                        <td className="text-xs tabular-nums text-slate-500">{fmtMoney(Number(s.total_deductions), s.currency)}</td>
                        <td className="text-xs font-semibold tabular-nums text-slate-900">{fmtMoney(Number(s.net_salary), s.currency)}</td>
                        <td>
                          <Badge tone={s.status === 'paid' ? 'emerald' : s.status === 'approved' ? 'blue' : 'amber'}>{s.status}</Badge>
                        </td>
                        <td className="text-right">
                          <button type="button" onClick={() => downloadPayslip(s.id)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                            <DownloadSimple size={12} /> Payslip
                          </button>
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

      {tab === 'performance' && detail.performance && (
        <div className="space-y-4">
          <Section title="Performance Reviews & Appraisals">
            {detail.performance.reviews.length === 0 ? (
              <Empty title="No performance reviews yet" />
            ) : (
              <div className="overflow-x-auto -mx-4">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Cycle</th>
                      <th>Self Rating</th>
                      <th>Manager Rating</th>
                      <th>Final Rating</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.performance.reviews.map((r) => (
                      <tr key={r.id}>
                        <td className="font-semibold text-slate-900">{r.cycle_name}</td>
                        <td className="text-xs">{r.self_rating ?? '—'}</td>
                        <td className="text-xs">{r.manager_rating ?? '—'}</td>
                        <td className="text-xs font-semibold">{r.final_rating ?? '—'}</td>
                        <td><Badge tone={r.status === 'completed' ? 'emerald' : 'amber'}>{r.status.replace('_', ' ')}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
          <Section title="Performance Improvement Plans">
            {detail.performance.pips.length === 0 ? (
              <Empty title="No PIPs on record" />
            ) : (
              <div className="space-y-2">
                {detail.performance.pips.map((p) => (
                  <div key={p.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">{p.start_date} → {p.end_date}</span>
                      <Badge tone={p.status === 'active' ? 'amber' : 'neutral'}>{p.status.replace('_', ' ')}</Badge>
                    </div>
                    <p className="mt-1 text-slate-600">{p.gaps}</p>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </div>
      )}

      {tab === 'goals' && (
        <Section title={`Goals & KPIs (${detail.goals.length})`}>
          {detail.goals.length === 0 ? (
            <Empty title="No goals assigned yet" />
          ) : (
            <div className="space-y-2.5">
              {detail.goals.map((g) => (
                <div key={g.id} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{g.title}</div>
                      <div className="text-[11px] text-slate-500">KPI: {g.kpi_name} · Due {fmtDate(g.due_date)}</div>
                    </div>
                    <Badge tone={g.status === 'completed' ? 'emerald' : g.status === 'at_risk' ? 'rose' : 'blue'}>{g.progress_pct}%</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {tab === 'training' && (
        <Section
          title={`Training & Certifications (${detail.trainings.length})`}
          actions={
            detail.can.manage_trainings ? (
              <button type="button" onClick={() => setTrainingOpen(true)} className="crm-btn-primary h-7 px-2.5 text-[11px]">
                <Plus size={12} weight="bold" /> Add Training
              </button>
            ) : null
          }
        >
          {detail.trainings.length === 0 ? (
            <Empty title="No training or certifications logged" />
          ) : (
            <div className="overflow-x-auto -mx-4">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Provider</th>
                    <th>Category</th>
                    <th>Issued / Expiry</th>
                    <th>Status</th>
                    {detail.can.edit_profile && <th className="text-right">Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {detail.trainings.map((t) => (
                    <tr key={t.id}>
                      <td className="font-semibold text-slate-900">{t.title}</td>
                      <td className="text-xs text-slate-600">{t.provider || '—'}</td>
                      <td className="capitalize text-xs">{t.category}</td>
                      <td className="text-xs text-slate-500">{fmtDate(t.issued_on)} {t.expires_on ? `→ ${fmtDate(t.expires_on)}` : ''}</td>
                      <td><Badge tone={t.status === 'completed' ? 'emerald' : 'neutral'}>{t.status.replace('_', ' ')}</Badge></td>
                      {detail.can.edit_profile && (
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              await hrApi.deleteEmployeeTraining(profile.id, t.id);
                              showToast('Training removed', 'info');
                              load.reload();
                            }}
                            className="crm-icon-btn text-rose-600"
                            aria-label="Remove training"
                          >
                            <Trash size={14} />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {tab === 'history' && (
        <div className="space-y-4">
          <Section title="Employee Activity History">
            {detail.history.length === 0 ? (
              <Empty title="No activity logged yet" />
            ) : (
              <ul className="space-y-2.5">
                {detail.history.map((h) => (
                  <li key={h.id} className="border-l-2 border-slate-200 pl-3 text-xs">
                    <div className="font-semibold text-slate-900">{h.summary}</div>
                    {h.reason && <div className="text-slate-600">Reason: {h.reason}</div>}
                    <div className="text-[11px] text-slate-400">
                      {h.actor_name} · {fmtDateTime(h.created_at)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Recorded HR Emails">
            {detail.emails.length === 0 ? (
              <Empty title="No emails sent to this employee" />
            ) : (
              <div className="space-y-2">
                {detail.emails.map((e) => (
                  <div key={e.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">{e.subject}</span>
                      <Badge tone={e.status === 'sent' ? 'emerald' : 'neutral'}>{e.status}</Badge>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">{fmtDateTime(e.created_at)} · To {e.to_email}</div>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </div>
      )}

      {/* Modals */}
      <EditEmployeeModal
        open={editEmpOpen}
        onClose={() => setEditEmpOpen(false)}
        detail={detail}
        depts={depts}
        desigs={desigs}
        people={people}
        onSaved={() => {
          setEditEmpOpen(false);
          showToast('Employee record updated', 'success');
          load.reload();
        }}
      />
      <RevealSensitiveModal
        open={revealOpen}
        onClose={() => setRevealOpen(false)}
        profileId={profile.id}
        onRevealed={(data) => {
          setRevealed(data);
          setRevealOpen(false);
          showToast('Access logged in audit trail', 'info');
        }}
      />
      <EditSensitiveModal
        open={editSensitiveOpen}
        onClose={() => setEditSensitiveOpen(false)}
        profileId={profile.id}
        onSaved={() => {
          setEditSensitiveOpen(false);
          setRevealed(null);
          showToast('Identity & bank details updated', 'success');
          load.reload();
        }}
      />
      <UploadEmployeeDocModal
        open={uploadDocOpen}
        onClose={() => setUploadDocOpen(false)}
        profileId={profile.id}
        isHrAdmin={detail.can.edit_profile}
        onSaved={() => {
          setUploadDocOpen(false);
          showToast('Document uploaded', 'success');
          load.reload();
        }}
      />
      <SalaryStructureModal
        open={salaryOpen}
        onClose={() => setSalaryOpen(false)}
        profileId={profile.id}
        current={detail.payroll?.current_salary ?? null}
        onSaved={() => {
          setSalaryOpen(false);
          showToast('Salary structure saved', 'success');
          load.reload();
        }}
      />
      <AddTrainingModal
        open={trainingOpen}
        onClose={() => setTrainingOpen(false)}
        profileId={profile.id}
        onSaved={() => {
          setTrainingOpen(false);
          showToast('Training record added', 'success');
          load.reload();
        }}
      />
    </div>
  );
};

// ---- Modals ----

const EditEmployeeModal: React.FC<{
  open: boolean;
  onClose: () => void;
  detail: NonNullable<ReturnType<typeof useHrLoad<{ detail: Awaited<ReturnType<typeof hrApi.employee>> }>>['data']>['detail'];
  depts: OrgDepartment[];
  desigs: Designation[];
  people: Person[];
  onSaved: () => void;
}> = ({ open, onClose, detail, depts, desigs, people, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [orgDeptId, setOrgDeptId] = useState(detail.record.org_department_id ?? '');
  const [desigId, setDesigId] = useState(detail.record.designation_id ?? '');
  const [managerId, setManagerId] = useState(detail.profile.manager_id ?? '');
  const [jobTitle, setJobTitle] = useState(detail.profile.job_title ?? '');
  const [joinedOn, setJoinedOn] = useState(detail.profile.joined_on ?? '');
  const [empType, setEmpType] = useState(detail.record.employment_type);
  const [empStatus, setEmpStatus] = useState(detail.record.employment_status);
  const [probStatus, setProbStatus] = useState(detail.record.probation_status);
  const [probEnd, setProbEnd] = useState(detail.record.probation_end_date ?? '');
  const [workLocation, setWorkLocation] = useState(detail.record.work_location ?? '');
  const [workArr, setWorkArr] = useState(detail.record.work_arrangement ?? '');
  const [marital, setMarital] = useState(detail.record.marital_status);
  const [ssfEnrolled, setSsfEnrolled] = useState(detail.record.ssf_enrolled);
  const [ssfNumber, setSsfNumber] = useState(detail.record.ssf_number ?? '');
  const [reason, setReason] = useState('');

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() =>
      hrApi.updateEmployee(detail.profile.id, {
        org_department_id: orgDeptId || null,
        designation_id: desigId || null,
        manager_id: managerId || null,
        job_title: jobTitle || null,
        joined_on: joinedOn || null,
        employment_type: empType,
        employment_status: empStatus,
        probation_status: probStatus,
        probation_end_date: probEnd || null,
        work_location: workLocation || null,
        work_arrangement: workArr || null,
        marital_status: marital,
        ssf_enrolled: ssfEnrolled,
        ssf_number: ssfNumber || null,
        reason: reason || null,
      }),
    );
    if (res) onSaved();
  };

  return (
    <Modal open={open} title="Edit Employee Record" onClose={onClose} busy={busy} size="lg">
      <form onSubmit={save} className="space-y-3">
        <FormError message={error} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Org Department" error={fields.org_department_id}>
            <select className="crm-select w-full" value={orgDeptId} onChange={(e) => setOrgDeptId(e.target.value)}>
              <option value="">Unassigned</option>
              {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label="Designation" error={fields.designation_id}>
            <select className="crm-select w-full" value={desigId} onChange={(e) => setDesigId(e.target.value)}>
              <option value="">Unassigned</option>
              {desigs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label="Reporting Manager" error={fields.manager_id}>
            <select className="crm-select w-full" value={managerId} onChange={(e) => setManagerId(e.target.value)}>
              <option value="">None</option>
              {people.filter((p) => p.id !== detail.profile.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
          </Field>
          <Field label="Job Title" error={fields.job_title}>
            <input className="crm-input w-full" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
          </Field>
          <Field label="Joining Date" error={fields.joined_on}>
            <input type="date" className="crm-input w-full" value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} />
          </Field>
          <Field label="Employment Type">
            <select className="crm-select w-full" value={empType} onChange={(e) => setEmpType(e.target.value as typeof empType)}>
              {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABELS[t]}</option>)}
            </select>
          </Field>
          <Field label="Employment Status">
            <select className="crm-select w-full" value={empStatus} onChange={(e) => setEmpStatus(e.target.value as typeof empStatus)}>
              {EMPLOYMENT_STATUSES.map((s) => <option key={s} value={s}>{EMPLOYMENT_STATUS_LABELS[s]}</option>)}
            </select>
          </Field>
          <Field label="Probation Status">
            <select className="crm-select w-full" value={probStatus} onChange={(e) => setProbStatus(e.target.value as typeof probStatus)}>
              {PROBATION_STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
            </select>
          </Field>
          <Field label="Probation End Date">
            <input type="date" className="crm-input w-full" value={probEnd} onChange={(e) => setProbEnd(e.target.value)} />
          </Field>
          <Field label="Work Arrangement">
            <select className="crm-select w-full" value={workArr} onChange={(e) => setWorkArr(e.target.value)}>
              <option value="">Not specified</option>
              {WORK_ARRANGEMENTS.map((w) => <option key={w} value={w}>{w}</option>)}
            </select>
          </Field>
          <Field label="Work Location">
            <input className="crm-input w-full" value={workLocation} onChange={(e) => setWorkLocation(e.target.value)} />
          </Field>
          <Field label="Tax Marital Status">
            <select className="crm-select w-full" value={marital} onChange={(e) => setMarital(e.target.value as 'single' | 'married')}>
              <option value="single">Single</option>
              <option value="married">Married</option>
            </select>
          </Field>
          <Field label="SSF Number">
            <input className="crm-input w-full" value={ssfNumber} onChange={(e) => setSsfNumber(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 pt-5 text-xs text-slate-700">
            <input type="checkbox" checked={ssfEnrolled} onChange={(e) => setSsfEnrolled(e.target.checked)} />
            Enrolled in Social Security Fund (SSF)
          </label>
        </div>
        <Field label="Reason for change (audit log)">
          <input className="crm-input w-full" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional note for employee history" />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Save Changes'}</button>
        </div>
      </form>
    </Modal>
  );
};

const RevealSensitiveModal: React.FC<{ open: boolean; onClose: () => void; profileId: string; onRevealed: (d: Record<SensitiveField, string | null>) => void }> = ({ open, onClose, profileId, onRevealed }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [purpose, setPurpose] = useState('');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.revealEmployeeSensitive(profileId, purpose));
    if (res) onRevealed(res);
  };
  return (
    <Modal open={open} title="Reveal Sensitive Identity & Bank Info" onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <p className="text-xs text-slate-600">This access will be permanently recorded in the sensitive access audit log.</p>
        <FormError message={error} />
        <Field label="Reason for viewing" required error={fields.purpose}>
          <textarea className="crm-textarea w-full" rows={2} required value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Verifying bank account for payroll transfer" />
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Logging…' : 'Reveal'}</button>
        </div>
      </form>
    </Modal>
  );
};

const EditSensitiveModal: React.FC<{ open: boolean; onClose: () => void; profileId: string; onSaved: () => void }> = ({ open, onClose, profileId, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [form, setForm] = useState<Record<string, string>>({});
  const set = (k: string, v: string) => setForm((p) => ({ ...p, [k]: v }));
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.updateEmployeeSensitive(profileId, form));
    if (res) onSaved();
  };
  return (
    <Modal open={open} title="Update Identity & Banking Details" onClose={onClose} busy={busy} size="lg">
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <p className="text-[11px] text-slate-500">Leave a field blank to keep the existing value on file.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {SENSITIVE_FIELDS.map((k) => (
            <Field key={k} label={SENSITIVE_LABELS[k]} error={fields[k]}>
              <input
                type={k === 'citizenship_issue_date' ? 'date' : 'text'}
                className="crm-input w-full"
                value={form[k] ?? ''}
                onChange={(e) => set(k, e.target.value)}
              />
            </Field>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
};

const UploadEmployeeDocModal: React.FC<{ open: boolean; onClose: () => void; profileId: string; isHrAdmin: boolean; onSaved: () => void }> = ({ open, onClose, profileId, isHrAdmin, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [title, setTitle] = useState('');
  const [docType, setDocType] = useState('contract');
  const [sensitive, setSensitive] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    const up = await fileToUpload(file);
    const res = await submit(() => hrApi.uploadEmployeeDocument(profileId, { title, doc_type: docType, sensitive, file: up }));
    if (res) onSaved();
  };
  return (
    <Modal open={open} title="Upload Employee Document" onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Document title" required error={fields.title}>
          <input className="crm-input w-full" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Signed Employment Agreement" />
        </Field>
        <Field label="Document type">
          <input className="crm-input w-full" value={docType} onChange={(e) => setDocType(e.target.value)} />
        </Field>
        <Field label="File (PDF, JPG, PNG up to 5 MB)" required error={fields.file}>
          <input type="file" accept=".pdf,.jpg,.jpeg,.png" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-xs" />
        </Field>
        {isHrAdmin && (
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} />
            Mark as sensitive identity document (HR Admin only)
          </label>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy || !file} className="crm-btn-primary">{busy ? 'Uploading…' : 'Upload'}</button>
        </div>
      </form>
    </Modal>
  );
};

const SalaryStructureModal: React.FC<{ open: boolean; onClose: () => void; profileId: string; current: { basic_salary: number; house_rent_allowance: number; transport_allowance: number; overtime_hourly_rate: number; default_bonus: number; default_incentive: number } | null; onSaved: () => void }> = ({ open, onClose, profileId, current, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [basic, setBasic] = useState(String(current?.basic_salary ?? 45000));
  const [hra, setHra] = useState(String(current?.house_rent_allowance ?? 10000));
  const [transport, setTransport] = useState(String(current?.transport_allowance ?? 5000));
  const [otRate, setOtRate] = useState(String(current?.overtime_hourly_rate ?? 0));
  const [bonus, setBonus] = useState(String(current?.default_bonus ?? 0));
  const [incentive, setIncentive] = useState(String(current?.default_incentive ?? 0));
  const [reason, setReason] = useState('');

  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() =>
      hrApi.saveSalaryStructure(profileId, {
        effective_from: effectiveFrom,
        currency: 'NPR',
        basic_salary: Number(basic),
        house_rent_allowance: Number(hra),
        transport_allowance: Number(transport),
        overtime_hourly_rate: Number(otRate),
        default_bonus: Number(bonus),
        default_incentive: Number(incentive),
        revision_reason: reason || null,
      }),
    );
    if (res) onSaved();
  };

  return (
    <Modal open={open} title="Set / Revise Salary Structure (NPR)" onClose={onClose} busy={busy} size="lg">
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Effective from" required error={fields.effective_from}>
            <input type="date" className="crm-input w-full" required value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          </Field>
          <Field label="Basic salary (NPR)" required error={fields.basic_salary}>
            <input type="number" min="0" step="0.01" className="crm-input w-full" required value={basic} onChange={(e) => setBasic(e.target.value)} />
          </Field>
          <Field label="House rent allowance">
            <input type="number" min="0" step="0.01" className="crm-input w-full" value={hra} onChange={(e) => setHra(e.target.value)} />
          </Field>
          <Field label="Transport allowance">
            <input type="number" min="0" step="0.01" className="crm-input w-full" value={transport} onChange={(e) => setTransport(e.target.value)} />
          </Field>
          <Field label="Overtime hourly rate (0 = auto)">
            <input type="number" min="0" step="0.01" className="crm-input w-full" value={otRate} onChange={(e) => setOtRate(e.target.value)} />
          </Field>
          <Field label="Default monthly bonus">
            <input type="number" min="0" step="0.01" className="crm-input w-full" value={bonus} onChange={(e) => setBonus(e.target.value)} />
          </Field>
          <Field label="Default monthly incentive">
            <input type="number" min="0" step="0.01" className="crm-input w-full" value={incentive} onChange={(e) => setIncentive(e.target.value)} />
          </Field>
          <Field label="Revision reason">
            <input className="crm-input w-full" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Annual appraisal revision" />
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Save Salary Structure'}</button>
        </div>
      </form>
    </Modal>
  );
};

const AddTrainingModal: React.FC<{ open: boolean; onClose: () => void; profileId: string; onSaved: () => void }> = ({ open, onClose, profileId, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [title, setTitle] = useState('');
  const [provider, setProvider] = useState('');
  const [category, setCategory] = useState('certification');
  const [issuedOn, setIssuedOn] = useState('');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.saveEmployeeTraining(profileId, null, { title, provider: provider || null, category, status: 'completed', issued_on: issuedOn || null }));
    if (res) onSaved();
  };
  return (
    <Modal open={open} title="Add Training / Certification" onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Title" required error={fields.title}>
          <input className="crm-input w-full" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. AWS Solutions Architect Associate" />
        </Field>
        <Field label="Provider">
          <input className="crm-input w-full" value={provider} onChange={(e) => setProvider(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">
            <select className="crm-select w-full" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="training">Training</option>
              <option value="certification">Certification</option>
              <option value="workshop">Workshop</option>
              <option value="compliance">Compliance</option>
            </select>
          </Field>
          <Field label="Issued date">
            <input type="date" className="crm-input w-full" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
};
