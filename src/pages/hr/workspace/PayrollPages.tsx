import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle, CurrencyDollar, DownloadSimple, PaperPlaneTilt, PencilSimple, Plus, Target, XCircle } from '@phosphor-icons/react';
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/context/AuthContext';
import { crmStore } from '@/lib/crmStore';
import { formatCurrency } from '@/lib/formatters';
import { CurrencyCode, type IncentiveRequest, type MyTargetProgress } from '@/types/crm';
import { base64ToBlobUrl, hrApi, type PayrollConfig, type PayrollRunDetail, type Payslip, type Person, type RunBankDetail, type TaxSlab } from '@/lib/hrms/api';
import { Badge, Empty, ErrorState, Field, FormError, KeyValue, Loading, Modal, PageHeader, Section, fmtMoney, nepalToday, useHrLoad, useSubmit } from '../recruitment/ui';
import { OvertimeReviewSection } from './OvertimeSections';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const INCENTIVE_STATUS_META: Record<
  IncentiveRequest['status'],
  { label: string; tone: 'amber' | 'blue' | 'emerald' | 'rose' }
> = {
  pending_team_lead: { label: 'Pending Team Lead', tone: 'amber' },
  forwarded_to_hr: { label: 'Forwarded to HR', tone: 'blue' },
  approved: { label: 'Approved by HR', tone: 'emerald' },
  rejected: { label: 'Rejected', tone: 'rose' },
};

const PAYMENT_METHOD_LABELS: Record<string, string> = { bank_transfer: 'Bank transfer', cheque: 'Cheque', cash: 'Cash', other: 'Other' };

const nepalDate = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' });

export const MyPayslipsPage: React.FC = () => {
  const { showToast } = useToast();
  const { user } = useAuth();
  const load = useHrLoad(() => hrApi.myPayslips(), []);
  const [targetProgress, setTargetProgress] = useState<MyTargetProgress | null>(null);
  const [incentives, setIncentives] = useState<IncentiveRequest[]>([]);
  const [incentivesLoading, setIncentivesLoading] = useState(true);
  const [requestOpen, setRequestOpen] = useState(false);
  const [openSlip, setOpenSlip] = useState<Payslip | null>(null);

  const loadIncentiveData = useCallback(async () => {
    try {
      setIncentivesLoading(true);
      const [progress, reqs] = await Promise.all([
        crmStore.getMyTargetProgress().catch(() => null),
        crmStore.listIncentiveRequests().catch(() => []),
      ]);
      setTargetProgress(progress);
      setIncentives(user?.id ? reqs.filter((r) => r.userId === user.id) : reqs);
    } finally {
      setIncentivesLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    loadIncentiveData();
    const handleUpdate = () => loadIncentiveData();
    window.addEventListener('crm-data-updated', handleUpdate);
    return () => window.removeEventListener('crm-data-updated', handleUpdate);
  }, [loadIncentiveData]);

  const activeCurrentMonthRequest = targetProgress
    ? incentives.find(
        (r) => r.periodMonth === targetProgress.periodMonth && r.status !== 'rejected'
      )
    : undefined;
  const canRequestIncentive = Boolean(
    targetProgress?.targetMet && !activeCurrentMonthRequest
  );

  const clientPct =
    targetProgress && targetProgress.clientTarget > 0
      ? Math.min(100, Math.round((targetProgress.clientsAchieved / targetProgress.clientTarget) * 100))
      : 0;
  const earningPct =
    targetProgress && targetProgress.earningTargetNpr > 0
      ? Math.min(100, Math.round((targetProgress.earningAchievedNpr / targetProgress.earningTargetNpr) * 100))
      : 0;

  const download = async (id: string) => {
    try {
      const res = await hrApi.payslipPdf(id);
      if (res.url) window.open(res.url, '_blank', 'noopener,noreferrer');
      else if (res.data) {
        const url = base64ToBlobUrl(res.data, 'application/pdf');
        const a = document.createElement('a');
        a.href = url;
        a.download = res.file_name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to download payslip.', 'error');
    }
  };

  return (
    <div className="crm-page">
      <PageHeader title="My Payslips" subtitle="Monthly target progress, incentive requests, and approved payslips in NPR." />

      <Section
        title={`Monthly Target & Incentive Request${targetProgress ? ` (${targetProgress.periodMonth})` : ''}`}
        actions={
          <button
            type="button"
            disabled={!canRequestIncentive}
            onClick={() => setRequestOpen(true)}
            title={
              activeCurrentMonthRequest
                ? 'You already have an active incentive request for this month.'
                : !targetProgress?.targetMet
                  ? 'You can request an incentive only after your monthly target is met.'
                  : 'Request monthly target incentive'
            }
            className="crm-btn-primary h-8 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <PaperPlaneTilt size={14} weight="bold" />
            Request Incentive
          </button>
        }
      >
        {incentivesLoading && !targetProgress ? (
          <Loading rows={2} />
        ) : !targetProgress ? (
          <Empty title="Target progress unavailable" hint="Unable to load your monthly target progress." />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <Target size={15} className="text-blue-600" />
                <span>
                  {targetProgress.hasTarget
                    ? targetProgress.targetMet
                      ? 'Your monthly target is met. You are eligible to request an incentive.'
                      : 'Complete your monthly target to unlock incentive requests.'
                    : 'No monthly target is assigned for this period yet.'}
                </span>
              </div>
              <Badge tone={targetProgress.targetMet ? 'emerald' : 'amber'}>
                {targetProgress.targetMet ? 'Target Met' : 'Target Not Met'}
              </Badge>
            </div>

            {targetProgress.hasTarget && (targetProgress.clientTarget > 0 || targetProgress.earningTargetNpr > 0) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {targetProgress.clientTarget > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-medium text-slate-600">Clients Onboarded</span>
                      <span className="font-bold tabular-nums text-slate-900">
                        {targetProgress.clientsAchieved} / {targetProgress.clientTarget} ({clientPct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${targetProgress.clientsAchieved >= targetProgress.clientTarget ? 'bg-emerald-600' : 'bg-blue-600'}`}
                        style={{ width: `${clientPct}%` }}
                      />
                    </div>
                  </div>
                )}

                {targetProgress.earningTargetNpr > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-medium text-slate-600">Earning Target</span>
                      <span className="font-bold tabular-nums text-slate-900">{earningPct}%</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${targetProgress.earningAchievedNpr >= targetProgress.earningTargetNpr ? 'bg-emerald-600' : 'bg-blue-600'}`}
                        style={{ width: `${earningPct}%` }}
                      />
                    </div>
                    <div className="mt-1.5 text-[11px] tabular-nums text-slate-600">
                      {formatCurrency(targetProgress.earningAchievedNpr, CurrencyCode.NPR)} /{' '}
                      {formatCurrency(targetProgress.earningTargetNpr, CurrencyCode.NPR)}
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeCurrentMonthRequest && (
              <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Incentive request for <strong>{activeCurrentMonthRequest.periodMonth}</strong> submitted
                  {activeCurrentMonthRequest.requestedAmountNpr
                    ? ` (${formatCurrency(activeCurrentMonthRequest.requestedAmountNpr, CurrencyCode.NPR)})`
                    : ''}
                  .
                </span>
                <Badge tone={INCENTIVE_STATUS_META[activeCurrentMonthRequest.status].tone}>
                  {INCENTIVE_STATUS_META[activeCurrentMonthRequest.status].label}
                </Badge>
              </div>
            )}

            {incentives.length > 0 && (
              <div className="overflow-x-auto -mx-4">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Period</th>
                      <th>Target Snapshot</th>
                      <th>Requested</th>
                      <th>Note</th>
                      <th>Status</th>
                      <th>Review Trail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {incentives.map((req) => {
                      const meta = INCENTIVE_STATUS_META[req.status];
                      return (
                        <tr key={req.id}>
                          <td className="font-semibold text-slate-900">{req.periodMonth}</td>
                          <td className="text-xs tabular-nums text-slate-600">
                            {req.targetSnapshot.clientTarget > 0
                              ? `Clients ${req.targetSnapshot.clientsAchieved}/${req.targetSnapshot.clientTarget}`
                              : ''}
                            {req.targetSnapshot.clientTarget > 0 && req.targetSnapshot.earningTargetNpr > 0 ? ' · ' : ''}
                            {req.targetSnapshot.earningTargetNpr > 0
                              ? `Earnings ${formatCurrency(req.targetSnapshot.earningAchievedNpr, CurrencyCode.NPR)}`
                              : ''}
                          </td>
                          <td className="text-xs tabular-nums">
                            {req.requestedAmountNpr
                              ? formatCurrency(req.requestedAmountNpr, CurrencyCode.NPR)
                              : 'Standard'}
                          </td>
                          <td className="text-xs text-slate-600 max-w-xs truncate">{req.note || '—'}</td>
                          <td><Badge tone={meta.tone}>{meta.label}</Badge></td>
                          <td className="text-[11px] text-slate-500">
                            {req.teamLeadReviewedByName ? `TL: ${req.teamLeadReviewedByName}` : 'Awaiting Team Lead'}
                            {req.hrReviewedByName ? ` · HR: ${req.hrReviewedByName}` : ''}
                            {req.rejectionReason ? ` (${req.rejectionReason})` : ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Section>

      {requestOpen && targetProgress && (
        <RequestIncentiveModal
          progress={targetProgress}
          onClose={() => setRequestOpen(false)}
          onSubmitted={() => {
            setRequestOpen(false);
            showToast('Incentive request sent to your Team Lead for verification.', 'success');
            loadIncentiveData();
          }}
        />
      )}

      <Section title="Payslip History">
        {load.error ? (
          <ErrorState message={load.error} onRetry={load.reload} />
        ) : load.loading && !load.data ? (
          <Loading rows={4} />
        ) : !load.data?.length ? (
          <Empty title="No payslips available yet" hint="Approved and paid monthly payslips will appear here automatically." />
        ) : (
          <div className="overflow-x-auto -mx-4">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Payslip</th>
                  <th>Period</th>
                  <th>Days (Pres / Paid / Unpaid)</th>
                  <th>Gross</th>
                  <th>SSF</th>
                  <th>Income Tax</th>
                  <th>Net Pay</th>
                  <th>Status</th>
                  <th className="text-right">PDF</th>
                </tr>
              </thead>
              <tbody>
                {load.data.map((s) => (
                  <tr key={s.id}>
                    <td className="font-mono text-xs">{s.payslip_code}</td>
                    <td className="font-semibold text-slate-900">{MONTHS[(s.month - 1) % 12]} {s.year}</td>
                    <td className="text-xs tabular-nums">{s.present_days} / {s.paid_leave_days} / {s.unpaid_leave_days + s.absent_days}</td>
                    <td className="text-xs tabular-nums">{fmtMoney(Number(s.gross_salary), s.currency)}</td>
                    <td className="text-xs tabular-nums">{fmtMoney(Number(s.ssf_employee), s.currency)}</td>
                    <td className="text-xs tabular-nums">{fmtMoney(Number(s.income_tax), s.currency)}</td>
                    <td className="text-xs font-bold tabular-nums text-slate-900">{fmtMoney(Number(s.net_salary), s.currency)}</td>
                    <td><Badge tone={s.status === 'paid' ? 'emerald' : 'blue'}>{s.status}</Badge></td>
                    <td className="text-right">
                      <div className="inline-flex gap-1.5">
                        <button type="button" onClick={() => setOpenSlip(s)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                          View
                        </button>
                        <button type="button" onClick={() => download(s.id)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                          <DownloadSimple size={12} /> Download
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {openSlip && <PayslipDistributionModal slip={openSlip} onClose={() => setOpenSlip(null)} />}
    </div>
  );
};

/** Where one month's money went: bank, Social Security Fund and tax. */
const PayslipDistributionModal: React.FC<{ slip: Payslip; onClose: () => void }> = ({ slip, onClose }) => {
  const paid = slip.status === 'paid';
  const ssfEmployee = Number(slip.ssf_employee);
  const ssfEmployer = Number(slip.ssf_employer);
  const account = [slip.paid_bank_name, slip.paid_account_last4 ? `account ending ${slip.paid_account_last4}` : null].filter(Boolean).join(', ');
  const row = (label: string, amount: number, strong = false) => (
    <div className={`flex items-center justify-between gap-3 py-1.5 text-xs ${strong ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
      <span>{label}</span>
      <span className="tabular-nums">{fmtMoney(amount, slip.currency)}</span>
    </div>
  );
  return (
    <Modal open title={`Payslip ${MONTHS[(slip.month - 1) % 12]} ${slip.year}`} onClose={onClose}>
      <div className="space-y-4">
        <div>
          {row('Gross salary', Number(slip.gross_salary))}
          {row('Total deductions', Number(slip.total_deductions))}
          {row('Net salary', Number(slip.net_salary), true)}
        </div>
        <div className="border-t border-slate-200 pt-3">
          <h4 className="mb-1 text-xs font-semibold text-slate-900">Payment distribution</h4>
          {row(paid ? `Salary paid to you${account ? ` (${account})` : ''}` : 'Salary to you (payment pending)', Number(slip.net_salary), true)}
          {ssfEmployee + ssfEmployer > 0 && (
            <>
              {row('Social Security Fund: your contribution', ssfEmployee)}
              {row('Social Security Fund: employer contribution, on top of your salary', ssfEmployer)}
              {row('Total to Social Security Fund', ssfEmployee + ssfEmployer, true)}
            </>
          )}
          {Number(slip.income_tax) > 0 && row('Income tax (TDS)', Number(slip.income_tax))}
        </div>
        {paid && (
          <dl className="grid grid-cols-3 gap-3 border-t border-slate-200 pt-3">
            <KeyValue label="Paid on">{slip.paid_at ? nepalDate(slip.paid_at) : '—'}</KeyValue>
            <KeyValue label="Method">{PAYMENT_METHOD_LABELS[slip.payment_method ?? ''] ?? '—'}</KeyValue>
            <KeyValue label="Reference">{slip.payment_reference}</KeyValue>
          </dl>
        )}
      </div>
    </Modal>
  );
};

export const HrPayrollPage: React.FC = () => {
  const { showToast } = useToast();
  const today = nepalToday();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<'runs' | 'incentives' | 'overtime' | 'salaries' | 'config'>(searchParams.get('tab') === 'overtime' ? 'overtime' : 'runs');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [genOpen, setGenOpen] = useState(false);
  const [salaryPerson, setSalaryPerson] = useState<string | null>(null);
  const [payModal, setPayModal] = useState(false);
  const [paySlip, setPaySlip] = useState<PayrollRunDetail['payslips'][number] | null>(null);
  const [holdSlip, setHoldSlip] = useState<PayrollRunDetail['payslips'][number] | null>(null);
  const [ssfModal, setSsfModal] = useState(false);
  const [bank, setBank] = useState<{ runId: string; rows: Map<string, RunBankDetail> } | null>(null);
  const [bankBusy, setBankBusy] = useState(false);
  const [adjustSlip, setAdjustSlip] = useState<PayrollRunDetail['payslips'][number] | null>(null);
  const [incentiveRequests, setIncentiveRequests] = useState<IncentiveRequest[]>([]);
  const [incentiveBusyId, setIncentiveBusyId] = useState<string | null>(null);

  const loadIncentives = useCallback(async () => {
    try {
      const list = await crmStore.listIncentiveRequests();
      setIncentiveRequests(list);
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    loadIncentives();
    const handleUpdate = () => loadIncentives();
    window.addEventListener('crm-data-updated', handleUpdate);
    return () => window.removeEventListener('crm-data-updated', handleUpdate);
  }, [loadIncentives]);

  const handleHrIncentiveDecision = async (
    requestId: string,
    action: 'approve' | 'reject'
  ) => {
    try {
      setIncentiveBusyId(requestId);
      await crmStore.reviewIncentiveRequest(requestId, { action });
      showToast(
        action === 'approve' ? 'Incentive request approved.' : 'Incentive request rejected.',
        'success'
      );
      await loadIncentives();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update incentive request.', 'error');
    } finally {
      setIncentiveBusyId(null);
    }
  };

  const pendingHrIncentiveCount = incentiveRequests.filter(
    (r) => r.status === 'forwarded_to_hr'
  ).length;

  const load = useHrLoad(async () => {
    const me = await hrApi.me();
    const [config, runs, salaries, people, overtime] = await Promise.all([
      hrApi.payrollConfig(),
      hrApi.payrollRuns(),
      hrApi.salaryStructures(),
      me.can.administer_hr || me.can.finance || me.can.admin ? hrApi.people() : Promise.resolve([] as Person[]),
      me.can.administer_hr ? hrApi.overtimeRequests() : Promise.resolve([]),
    ]);
    const activeId = selectedRunId ?? runs[0]?.id ?? null;
    const runDetail = activeId ? await hrApi.payrollRun(activeId).catch(() => null) : null;
    return { me, config, runs, salaries, people, overtime, runDetail };
  }, [selectedRunId]);

  const downloadSlip = async (id: string) => {
    try {
      const res = await hrApi.payslipPdf(id);
      if (res.url) window.open(res.url, '_blank', 'noopener,noreferrer');
      else if (res.data) {
        const url = base64ToBlobUrl(res.data, 'application/pdf');
        const a = document.createElement('a');
        a.href = url;
        a.download = res.file_name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to download payslip.', 'error');
    }
  };

  const toggleBankDetails = async (runId: string) => {
    if (bank?.runId === runId) return setBank(null);
    try {
      setBankBusy(true);
      const rows = await hrApi.payrollBankDetails(runId);
      setBank({ runId, rows: new Map(rows.map((r) => [r.payslip_id, r])) });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load bank details.', 'error');
    } finally {
      setBankBusy(false);
    }
  };

  const releasePayment = async (payslipId: string) => {
    try {
      await hrApi.updatePayslipPayment(payslipId, { action: 'release' });
      showToast('Payment released', 'success');
      load.reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to release the payment.', 'error');
    }
  };

  const runAction = async (runId: string, action: 'hr_verify' | 'finance_approve' | 'return_to_draft' | 'cancel') => {
    try {
      await hrApi.advancePayrollRun(runId, { action });
      showToast('Payroll status updated', 'success');
      load.reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    }
  };

  const pendingOvertime = load.data?.overtime.filter((r) => r.status === 'pending_hr').length ?? 0;

  return (
    <div className="crm-page">
      <PageHeader
        title="Payroll & Salary Management"
        subtitle="Monthly NPR payroll with configurable Nepal tax slabs, SSF contributions, HR verification & Finance approval."
        actions={
          load.data?.me.can.administer_hr && (
            <button type="button" onClick={() => setGenOpen(true)} className="crm-btn-primary h-8">
              <Plus size={14} weight="bold" /> Generate Monthly Payroll
            </button>
          )
        }
      />

      <div className="flex gap-1 overflow-x-auto whitespace-nowrap border-b border-slate-200 pb-px">
        {([
          ['runs', 'Payroll Runs'],
          ['incentives', `Incentive Requests${pendingHrIncentiveCount > 0 ? ` (${pendingHrIncentiveCount})` : ''}`],
          ['overtime', `Overtime Stipends${pendingOvertime > 0 ? ` (${pendingOvertime})` : ''}`],
          ['salaries', 'Salary Structures'],
          ['config', 'Nepal Tax & SSF Config'],
        ] as const).filter(([k]) => k !== 'overtime' || load.data?.me.can.administer_hr).map(([k, label]) => (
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
      ) : load.data && tab === 'runs' && (
        <div className="space-y-4">
          {!load.data.config.validated_for_payroll && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
              Payroll tax slabs and SSF rates are not yet validated against current Nepal regulations. Go to <strong>Nepal Tax &amp; SSF Config</strong> to configure and validate them before generating payroll.
            </div>
          )}

          <Section title="Monthly Payroll Runs">
            {!load.data.runs.length ? (
              <Empty title="No payroll runs generated yet" />
            ) : (
              <div className="overflow-x-auto -mx-4">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Run Code</th>
                      <th>Period</th>
                      <th>Staff</th>
                      <th>Gross</th>
                      <th>Deductions</th>
                      <th>Employer SSF</th>
                      <th>Net Pay</th>
                      <th>Status</th>
                      <th className="text-right">View</th>
                    </tr>
                  </thead>
                  <tbody>
                    {load.data.runs.map((r) => (
                      <tr key={r.id} className={load.data!.runDetail?.run.id === r.id ? 'bg-blue-50/40' : ''}>
                        <td className="font-mono text-xs">{r.run_code}</td>
                        <td className="font-semibold text-slate-900">{MONTHS[(r.month - 1) % 12]} {r.year}</td>
                        <td className="tabular-nums text-xs">{r.employee_count}</td>
                        <td className="tabular-nums text-xs">{fmtMoney(Number(r.total_gross), r.currency)}</td>
                        <td className="tabular-nums text-xs">{fmtMoney(Number(r.total_deductions), r.currency)}</td>
                        <td className="tabular-nums text-xs">{fmtMoney(Number(r.total_employer_ssf), r.currency)}</td>
                        <td className="tabular-nums text-xs font-bold">{fmtMoney(Number(r.total_net), r.currency)}</td>
                        <td><Badge tone={r.status === 'paid' ? 'emerald' : r.status === 'finance_approved' ? 'blue' : r.status === 'cancelled' ? 'neutral' : 'amber'}>{r.status.replace('_', ' ')}</Badge></td>
                        <td className="text-right">
                          <button type="button" onClick={() => setSelectedRunId(r.id)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                            Open
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          {load.data.runDetail && (
            <Section
              title={`${load.data.runDetail.run.run_code} · ${MONTHS[(load.data.runDetail.run.month - 1) % 12]} ${load.data.runDetail.run.year}`}
              actions={
                <div className="flex flex-wrap gap-2">
                  {load.data.runDetail.can.view_bank_details && (
                    <button type="button" disabled={bankBusy} onClick={() => toggleBankDetails(load.data!.runDetail!.run.id)} className="crm-btn-secondary h-7 px-2.5 text-[11px]" title="Each opening is recorded in the access log">
                      {bank?.runId === load.data.runDetail.run.id ? 'Hide Bank Details' : bankBusy ? 'Loading…' : 'Show Bank Details'}
                    </button>
                  )}
                  {load.data.runDetail.can.hr_verify && (
                    <button type="button" onClick={() => runAction(load.data!.runDetail!.run.id, 'hr_verify')} className="crm-btn-primary h-7 px-2.5 text-[11px]">
                      <CheckCircle size={13} weight="bold" /> HR Verify &amp; Submit to Finance
                    </button>
                  )}
                  {load.data.runDetail.can.finance_approve && (
                    <button type="button" onClick={() => runAction(load.data!.runDetail!.run.id, 'finance_approve')} className="crm-btn-primary h-7 px-2.5 text-[11px]">
                      <CheckCircle size={13} weight="bold" /> Finance Approve
                    </button>
                  )}
                  {load.data.runDetail.can.finance_pay && (
                    <button type="button" onClick={() => setPayModal(true)} className="crm-btn-primary h-7 px-2.5 text-[11px]">
                      <CurrencyDollar size={13} weight="bold" /> Mark All Paid &amp; Issue Payslips
                    </button>
                  )}
                  {load.data.runDetail.can.return_to_draft && (
                    <button type="button" onClick={() => runAction(load.data!.runDetail!.run.id, 'return_to_draft')} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                      Return to Draft
                    </button>
                  )}
                </div>
              }
            >
              <div className="mb-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
                {load.data.runDetail.department_totals.map((d) => (
                  <div key={d.department_name} className="rounded-lg border border-slate-200 p-2.5 text-xs">
                    <div className="font-semibold text-slate-900">{d.department_name} ({d.count})</div>
                    <div className="mt-1 text-slate-600">Net: {fmtMoney(d.net, load.data!.runDetail!.run.currency)}</div>
                  </div>
                ))}
              </div>
              {load.data.runDetail.ssf_due.total > 0 && (
                <div className="mb-4 rounded-lg border border-slate-200 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">Social Security Fund deposit</span>
                    {load.data.runDetail.can.record_ssf_deposit && (
                      <button type="button" onClick={() => setSsfModal(true)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                        {load.data.runDetail.run.ssf_deposit_date ? 'Correct Deposit' : 'Record Deposit'}
                      </button>
                    )}
                  </div>
                  <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <KeyValue label="Employee + employer share">
                      {fmtMoney(load.data.runDetail.ssf_due.employee, load.data.runDetail.run.currency)} + {fmtMoney(load.data.runDetail.ssf_due.employer, load.data.runDetail.run.currency)}
                    </KeyValue>
                    <KeyValue label="Total due">{fmtMoney(load.data.runDetail.ssf_due.total, load.data.runDetail.run.currency)}</KeyValue>
                    <KeyValue label="Deposited">
                      {load.data.runDetail.run.ssf_deposit_date ? (
                        <>
                          {fmtMoney(Number(load.data.runDetail.run.ssf_deposit_amount), load.data.runDetail.run.currency)} on {load.data.runDetail.run.ssf_deposit_date}
                          {Number(load.data.runDetail.run.ssf_deposit_amount) !== load.data.runDetail.ssf_due.total && (
                            <span className="ml-1 text-amber-700">(differs from the total due)</span>
                          )}
                        </>
                      ) : (
                        'Not recorded yet'
                      )}
                    </KeyValue>
                    <KeyValue label="Reference">{load.data.runDetail.run.ssf_deposit_reference}</KeyValue>
                  </dl>
                </div>
              )}
              <div className="overflow-x-auto -mx-4">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      {bank?.runId === load.data.runDetail.run.id && <th>Bank Account</th>}
                      {bank?.runId === load.data.runDetail.run.id && <th>PAN / SSF No.</th>}
                      <th>Days (P / PL / UL+Abs)</th>
                      <th>Gross</th>
                      <th>SSF (Emp / Er)</th>
                      <th>Tax (TDS)</th>
                      <th>Unpaid Ded</th>
                      <th>Net Pay</th>
                      <th>Payment</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {load.data.runDetail.payslips.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <Link to={`/hr/directory/${s.profile_id}`} className="font-semibold text-slate-900 hover:text-blue-600">{s.employee_name}</Link>
                          <div className="text-[11px] text-slate-500">{s.department_name}</div>
                        </td>
                        {bank?.runId === load.data!.runDetail!.run.id && <BankCells detail={bank.rows.get(s.id)} />}
                        <td className="text-xs tabular-nums">{s.present_days} / {s.paid_leave_days} / {s.unpaid_leave_days + s.absent_days}</td>
                        <td className="text-xs tabular-nums">{fmtMoney(s.gross_salary, s.currency)}</td>
                        <td className="text-xs tabular-nums">{fmtMoney(s.ssf_employee, s.currency)} / {fmtMoney(s.ssf_employer, s.currency)}</td>
                        <td className="text-xs tabular-nums">{fmtMoney(s.income_tax, s.currency)}</td>
                        <td className="text-xs tabular-nums">{fmtMoney(s.unpaid_leave_deduction, s.currency)}</td>
                        <td className="text-xs font-bold tabular-nums">{fmtMoney(s.net_salary, s.currency)}</td>
                        <td className="text-xs">
                          {s.status === 'paid' ? (
                            <>
                              <Badge tone="emerald">Paid</Badge>
                              <div className="mt-0.5 text-[11px] text-slate-500">
                                {[s.paid_at && nepalDate(s.paid_at), PAYMENT_METHOD_LABELS[s.payment_method ?? ''], s.payment_reference].filter(Boolean).join(' · ')}
                              </div>
                            </>
                          ) : s.on_hold ? (
                            <>
                              <Badge tone="rose">On hold</Badge>
                              <div className="mt-0.5 text-[11px] text-slate-500">{s.payment_note}</div>
                            </>
                          ) : (
                            <Badge tone="amber">Pending</Badge>
                          )}
                        </td>
                        <td className="text-right">
                          <div className="inline-flex gap-1.5">
                            {load.data!.runDetail!.can.finance_pay && s.status !== 'paid' && (
                              s.on_hold ? (
                                <button type="button" onClick={() => releasePayment(s.id)} className="crm-btn-secondary h-7 px-2 text-[11px]">Release</button>
                              ) : (
                                <>
                                  <button type="button" onClick={() => setPaySlip(s)} className="crm-btn-primary h-7 px-2 text-[11px]">Mark Paid</button>
                                  <button type="button" onClick={() => setHoldSlip(s)} className="crm-btn-secondary h-7 px-2 text-[11px]">Hold</button>
                                </>
                              )
                            )}
                            {load.data!.runDetail!.can.edit && (
                              <button type="button" onClick={() => setAdjustSlip(s)} className="crm-btn-secondary h-7 px-2 text-[11px]">
                                <PencilSimple size={12} /> Adjust
                              </button>
                            )}
                            <button type="button" onClick={() => downloadSlip(s.id)} className="crm-btn-secondary h-7 px-2 text-[11px]">
                              <DownloadSimple size={12} /> PDF
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          )}
        </div>
      )}

      {load.data?.me.can.administer_hr && tab === 'overtime' && <OvertimeReviewSection requests={load.data.overtime} onChanged={load.reload} />}

      {load.data && tab === 'salaries' && (
        <Section
          title="Employee Salary Structures"
          actions={
            load.data.me.can.administer_hr && (
              <div className="flex items-center gap-2">
                <select className="crm-select h-8" value={salaryPerson ?? ''} onChange={(e) => e.target.value && setSalaryPerson(e.target.value)}>
                  <option value="">Set salary for employee…</option>
                  {load.data.people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                </select>
              </div>
            )
          }
        >
          {!load.data.salaries.length ? (
            <Empty title="No salary structures configured yet" hint="Select an employee above to configure their salary structure." />
          ) : (
            <div className="overflow-x-auto -mx-4">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Effective From</th>
                    <th>Basic</th>
                    <th>HRA</th>
                    <th>Transport</th>
                    <th>Monthly Gross</th>
                    <th>State</th>
                    {load.data.me.can.administer_hr && <th className="text-right">Revise</th>}
                  </tr>
                </thead>
                <tbody>
                  {load.data.salaries.map((s) => (
                    <tr key={s.id}>
                      <td className="font-semibold text-slate-900">{s.employee_name}</td>
                      <td className="font-mono text-xs">{s.effective_from}</td>
                      <td className="tabular-nums text-xs">{fmtMoney(s.basic_salary, s.currency)}</td>
                      <td className="tabular-nums text-xs">{fmtMoney(s.house_rent_allowance, s.currency)}</td>
                      <td className="tabular-nums text-xs">{fmtMoney(s.transport_allowance, s.currency)}</td>
                      <td className="tabular-nums text-xs font-semibold">{fmtMoney(s.monthly_fixed_gross, s.currency)}</td>
                      <td><Badge tone={s.is_current ? 'emerald' : 'neutral'}>{s.is_current ? 'Current' : 'History'}</Badge></td>
                      {load.data!.me.can.administer_hr && (
                        <td className="text-right">
                          {s.is_current && (
                            <button type="button" onClick={() => setSalaryPerson(s.profile_id)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                              Revise
                            </button>
                          )}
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

      {load.data && tab === 'config' && (
        <PayrollConfigPanel config={load.data.config} canEdit={load.data.me.can.administer_hr || load.data.me.can.finance} onSaved={load.reload} />
      )}

      {tab === 'incentives' && (
        <Section title="Forwarded Incentive Requests">
          {incentiveRequests.length === 0 ? (
            <Empty
              title="No incentive requests yet"
              hint="Incentive requests verified and forwarded by a department Team Lead will appear here for HR review."
            />
          ) : (
            <div className="overflow-x-auto -mx-4">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Period</th>
                    <th>Target Met</th>
                    <th>Requested</th>
                    <th>Team Lead Check</th>
                    <th>Status</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {incentiveRequests.map((req) => {
                    const meta = INCENTIVE_STATUS_META[req.status];
                    const canDecide = req.status === 'forwarded_to_hr';
                    return (
                      <tr key={req.id}>
                        <td>
                          <div className="font-semibold text-slate-900">{req.employeeName}</div>
                          <div className="text-[11px] text-slate-500 uppercase">{req.deptCode}</div>
                        </td>
                        <td className="text-xs font-semibold tabular-nums">{req.periodMonth}</td>
                        <td className="text-xs tabular-nums text-slate-600">
                          {req.targetSnapshot.clientTarget > 0
                            ? `Clients ${req.targetSnapshot.clientsAchieved}/${req.targetSnapshot.clientTarget}`
                            : ''}
                          {req.targetSnapshot.clientTarget > 0 && req.targetSnapshot.earningTargetNpr > 0 ? ' · ' : ''}
                          {req.targetSnapshot.earningTargetNpr > 0
                            ? `${formatCurrency(req.targetSnapshot.earningAchievedNpr, CurrencyCode.NPR)} / ${formatCurrency(req.targetSnapshot.earningTargetNpr, CurrencyCode.NPR)}`
                            : ''}
                        </td>
                        <td className="text-xs tabular-nums">
                          {req.requestedAmountNpr
                            ? formatCurrency(req.requestedAmountNpr, CurrencyCode.NPR)
                            : 'Standard'}
                          {req.note && <div className="text-[11px] text-slate-500 truncate max-w-[180px]">{req.note}</div>}
                        </td>
                        <td className="text-xs text-slate-600">
                          {req.teamLeadReviewedByName ? (
                            <span>Verified by {req.teamLeadReviewedByName}</span>
                          ) : (
                            <span className="text-slate-400">Pending Team Lead</span>
                          )}
                        </td>
                        <td><Badge tone={meta.tone}>{meta.label}</Badge></td>
                        <td className="text-right">
                          {canDecide ? (
                            <div className="inline-flex gap-1.5">
                              <button
                                type="button"
                                disabled={incentiveBusyId === req.id}
                                onClick={() => handleHrIncentiveDecision(req.id, 'approve')}
                                className="crm-btn-primary h-7 px-2.5 text-[11px] bg-emerald-600 hover:bg-emerald-700"
                              >
                                <CheckCircle size={12} weight="bold" /> Approve
                              </button>
                              <button
                                type="button"
                                disabled={incentiveBusyId === req.id}
                                onClick={() => handleHrIncentiveDecision(req.id, 'reject')}
                                className="crm-btn-secondary h-7 px-2.5 text-[11px] text-rose-600 hover:bg-rose-50"
                              >
                                <XCircle size={12} weight="bold" /> Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {req.hrReviewedByName ? `By ${req.hrReviewedByName}` : '—'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      <GeneratePayrollModal
        open={genOpen}
        onClose={() => setGenOpen(false)}
        defaultYear={Number(today.slice(0, 4))}
        defaultMonth={Number(today.slice(5, 7))}
        onGenerated={(runId) => {
          setGenOpen(false);
          setSelectedRunId(runId);
          showToast('Draft payroll generated', 'success');
          load.reload();
        }}
      />

      {salaryPerson && (
        <SetSalaryModal
          profileId={salaryPerson}
          employeeName={load.data?.people.find((p) => p.id === salaryPerson)?.full_name ?? 'Employee'}
          onClose={() => setSalaryPerson(null)}
          onSaved={() => {
            setSalaryPerson(null);
            showToast('Salary structure saved', 'success');
            load.reload();
          }}
        />
      )}

      {payModal && load.data?.runDetail && (
        <MarkPaidModal
          runId={load.data.runDetail.run.id}
          onClose={() => setPayModal(false)}
          onSaved={() => {
            setPayModal(false);
            showToast('Payments recorded and payslips issued', 'success');
            load.reload();
          }}
        />
      )}

      {paySlip && load.data?.runDetail && (
        <MarkPaidModal
          runId={load.data.runDetail.run.id}
          slip={paySlip}
          onClose={() => setPaySlip(null)}
          onSaved={() => {
            setPaySlip(null);
            showToast('Payment recorded and payslip issued', 'success');
            load.reload();
          }}
        />
      )}

      {holdSlip && (
        <HoldPaymentModal
          slip={holdSlip}
          onClose={() => setHoldSlip(null)}
          onSaved={() => {
            setHoldSlip(null);
            showToast('Payment put on hold', 'success');
            load.reload();
          }}
        />
      )}

      {ssfModal && load.data?.runDetail && (
        <SsfDepositModal
          detail={load.data.runDetail}
          onClose={() => setSsfModal(false)}
          onSaved={() => {
            setSsfModal(false);
            showToast('Social Security Fund deposit recorded', 'success');
            load.reload();
          }}
        />
      )}

      {adjustSlip && (
        <AdjustPayslipModal
          slip={adjustSlip}
          onClose={() => setAdjustSlip(null)}
          onSaved={() => {
            setAdjustSlip(null);
            showToast('Payslip recalculated', 'success');
            load.reload();
          }}
        />
      )}
    </div>
  );
};

const PayrollConfigPanel: React.FC<{ config: PayrollConfig; canEdit: boolean; onSaved: () => void }> = ({ config, canEdit, onSaved }) => {
  const { showToast } = useToast();
  const { busy, error, fields, submit } = useSubmit();
  const [fiscalYear, setFiscalYear] = useState(config.fiscal_year || '2082/83');
  const [scheme, setScheme] = useState<'ssf' | 'pf' | 'none'>(config.scheme);
  const [ssfEmp, setSsfEmp] = useState(String(config.ssf_employee_rate));
  const [ssfEr, setSsfEr] = useState(String(config.ssf_employer_rate));
  const [ssfBasis, setSsfBasis] = useState<'basic' | 'gross'>(config.ssf_apply_on);
  const [workDays, setWorkDays] = useState(String(config.working_days_basis));
  const [otMult, setOtMult] = useState(String(config.overtime_multiplier));
  const [singleSlabs, setSingleSlabs] = useState<TaxSlab[]>(config.tax_slabs_single.length ? config.tax_slabs_single : [{ up_to: 500000, rate: 1 }, { up_to: null, rate: 10 }]);
  const [marriedSlabs, setMarriedSlabs] = useState<TaxSlab[]>(config.tax_slabs_married.length ? config.tax_slabs_married : [{ up_to: 600000, rate: 1 }, { up_to: null, rate: 10 }]);
  const [validateNow, setValidateNow] = useState(config.validated_for_payroll);
  const [note, setNote] = useState(config.validation_note ?? '');

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() =>
      hrApi.savePayrollConfig({
        currency: 'NPR',
        fiscal_year: fiscalYear,
        scheme,
        ssf_employee_rate: Number(ssfEmp),
        ssf_employer_rate: Number(ssfEr),
        ssf_apply_on: ssfBasis,
        working_days_basis: Number(workDays),
        overtime_multiplier: Number(otMult),
        tax_slabs_single: singleSlabs,
        tax_slabs_married: marriedSlabs,
        validate_now: validateNow,
        validation_note: note,
      }),
    );
    if (res) {
      showToast('Payroll statutory configuration saved', 'success');
      onSaved();
    }
  };

  return (
    <Section title="Configurable Nepal Tax Slabs & SSF Rates (NPR)">
      <form onSubmit={save} className="space-y-4">
        <FormError message={error} />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Field label="Nepal Fiscal Year" required error={fields.fiscal_year}>
            <input className="crm-input w-full" disabled={!canEdit} required value={fiscalYear} onChange={(e) => setFiscalYear(e.target.value)} />
          </Field>
          <Field label="Statutory Scheme">
            <select className="crm-select w-full" disabled={!canEdit} value={scheme} onChange={(e) => setScheme(e.target.value as typeof scheme)}>
              <option value="ssf">Social Security Fund (SSF)</option>
              <option value="pf">Provident Fund (PF)</option>
              <option value="none">None</option>
            </select>
          </Field>
          <Field label="Employee SSF (%)" error={fields.ssf_employee_rate}>
            <input type="number" step="0.01" min="0" max="50" disabled={!canEdit} className="crm-input w-full" value={ssfEmp} onChange={(e) => setSsfEmp(e.target.value)} />
          </Field>
          <Field label="Employer SSF (%)">
            <input type="number" step="0.01" min="0" max="50" disabled={!canEdit} className="crm-input w-full" value={ssfEr} onChange={(e) => setSsfEr(e.target.value)} />
          </Field>
          <Field label="SSF Applied On">
            <select className="crm-select w-full" disabled={!canEdit} value={ssfBasis} onChange={(e) => setSsfBasis(e.target.value as 'basic' | 'gross')}>
              <option value="basic">Basic Salary</option>
              <option value="gross">Gross Salary</option>
            </select>
          </Field>
          <Field label="Monthly Working Days Basis">
            <input type="number" min="20" max="31" disabled={!canEdit} className="crm-input w-full" value={workDays} onChange={(e) => setWorkDays(e.target.value)} />
          </Field>
          <Field label="Overtime Multiplier">
            <input type="number" step="0.1" min="1" max="3" disabled={!canEdit} className="crm-input w-full" value={otMult} onChange={(e) => setOtMult(e.target.value)} />
          </Field>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <SlabEditor label="Single Annual Tax Slabs (NPR)" slabs={singleSlabs} onChange={setSingleSlabs} disabled={!canEdit} />
          <SlabEditor label="Married Annual Tax Slabs (NPR)" slabs={marriedSlabs} onChange={setMarriedSlabs} disabled={!canEdit} />
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <input type="checkbox" disabled={!canEdit} checked={validateNow} onChange={(e) => setValidateNow(e.target.checked)} />
            I confirm these tax slabs and SSF rates have been validated against current Nepal statutory regulations.
          </label>
          <input className="crm-input w-full" disabled={!canEdit} placeholder="Validation reference / Inland Revenue circular note…" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>

        {canEdit && (
          <div className="flex justify-end">
            <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Save & Update Config'}</button>
          </div>
        )}
      </form>
    </Section>
  );
};

const SlabEditor: React.FC<{ label: string; slabs: TaxSlab[]; onChange: (s: TaxSlab[]) => void; disabled: boolean }> = ({ label, slabs, onChange, disabled }) => (
  <div className="rounded-lg border border-slate-200 p-3 space-y-2">
    <div className="flex items-center justify-between">
      <span className="text-xs font-semibold text-slate-900">{label}</span>
      {!disabled && (
        <button
          type="button"
          onClick={() => onChange([...slabs.slice(0, -1), { up_to: 1000000, rate: 20 }, ...(slabs.length ? [slabs[slabs.length - 1]] : [{ up_to: null, rate: 30 }])]) }
          className="crm-btn-secondary h-6 px-2 text-[11px]"
        >
          + Slab
        </button>
      )}
    </div>
    {slabs.map((s, idx) => (
      <div key={idx} className="grid grid-cols-5 gap-2 items-center text-xs">
        <span className="text-slate-500">Up to</span>
        <input
          type="number"
          disabled={disabled || s.up_to === null}
          placeholder="Unlimited"
          value={s.up_to ?? ''}
          onChange={(e) => onChange(slabs.map((x, i) => (i === idx ? { ...x, up_to: e.target.value === '' ? null : Number(e.target.value) } : x)))}
          className="crm-input col-span-2"
        />
        <input
          type="number"
          step="0.1"
          min="0"
          max="60"
          disabled={disabled}
          value={s.rate}
          onChange={(e) => onChange(slabs.map((x, i) => (i === idx ? { ...x, rate: Number(e.target.value) } : x)))}
          className="crm-input"
        />
        <div className="flex items-center justify-between">
          <span>%</span>
          {!disabled && slabs.length > 1 && s.up_to !== null && (
            <button type="button" onClick={() => onChange(slabs.filter((_, i) => i !== idx))} className="text-rose-600 text-[11px]">Remove</button>
          )}
        </div>
      </div>
    ))}
  </div>
);

const GeneratePayrollModal: React.FC<{ open: boolean; onClose: () => void; defaultYear: number; defaultMonth: number; onGenerated: (id: string) => void }> = ({ open, onClose, defaultYear, defaultMonth, onGenerated }) => {
  const { busy, error, submit } = useSubmit();
  const [year, setYear] = useState(String(defaultYear));
  const [month, setMonth] = useState(String(defaultMonth));
  const [notes, setNotes] = useState('');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.generatePayrollRun({ year: Number(year), month: Number(month), notes: notes || undefined }));
    if (res) onGenerated(res.run.id);
  };
  return (
    <Modal open={open} title="Generate Monthly Payroll Run" onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Year" required><input type="number" className="crm-input w-full" required value={year} onChange={(e) => setYear(e.target.value)} /></Field>
          <Field label="Month" required>
            <select className="crm-select w-full" value={month} onChange={(e) => setMonth(e.target.value)}>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Notes"><input className="crm-input w-full" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Calculating…' : 'Generate Draft'}</button>
        </div>
      </form>
    </Modal>
  );
};

const SetSalaryModal: React.FC<{ profileId: string; employeeName: string; onClose: () => void; onSaved: () => void }> = ({ profileId, employeeName, onClose, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [effectiveFrom, setEffectiveFrom] = useState(nepalToday());
  const [basic, setBasic] = useState('45000');
  const [hra, setHra] = useState('10000');
  const [transport, setTransport] = useState('5000');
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
        revision_reason: reason || null,
      }),
    );
    if (res) onSaved();
  };
  return (
    <Modal open title={`Salary Structure — ${employeeName}`} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Effective from" required error={fields.effective_from}><input type="date" className="crm-input w-full" required value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} /></Field>
          <Field label="Basic salary (NPR)" required error={fields.basic_salary}><input type="number" min="0" className="crm-input w-full" required value={basic} onChange={(e) => setBasic(e.target.value)} /></Field>
          <Field label="HRA (NPR)"><input type="number" min="0" className="crm-input w-full" value={hra} onChange={(e) => setHra(e.target.value)} /></Field>
          <Field label="Transport (NPR)"><input type="number" min="0" className="crm-input w-full" value={transport} onChange={(e) => setTransport(e.target.value)} /></Field>
        </div>
        <Field label="Revision reason"><input className="crm-input w-full" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Save Structure'}</button>
        </div>
      </form>
    </Modal>
  );
};

const BankCells: React.FC<{ detail: RunBankDetail | undefined }> = ({ detail }) => (
  <>
    <td className="text-xs">
      {detail?.bank_account_no ? (
        <>
          <div className="font-mono font-semibold text-slate-900 select-all">{detail.bank_account_no}</div>
          <div className="text-[11px] text-slate-600">{detail.bank_account_name || '—'}</div>
          <div className="text-[11px] text-slate-500">{[detail.bank_name, detail.bank_branch].filter(Boolean).join(', ')}</div>
        </>
      ) : (
        <Badge tone="rose">No bank account on file</Badge>
      )}
    </td>
    <td className="font-mono text-[11px] text-slate-600">
      <div>PAN {detail?.pan_no || '—'}</div>
      <div>SSF {detail?.ssf_number || '—'}</div>
    </td>
  </>
);

const HoldPaymentModal: React.FC<{ slip: PayrollRunDetail['payslips'][number]; onClose: () => void; onSaved: () => void }> = ({ slip, onClose, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [note, setNote] = useState('');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.updatePayslipPayment(slip.id, { action: 'hold', note }));
    if (res) onSaved();
  };
  return (
    <Modal open title={`Hold Payment: ${slip.employee_name}`} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Reason (not shown to the employee)" required error={fields.note}>
          <input className="crm-input w-full" required maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Bank account number needs checking" />
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Put on Hold'}</button>
        </div>
      </form>
    </Modal>
  );
};

const SsfDepositModal: React.FC<{ detail: PayrollRunDetail; onClose: () => void; onSaved: () => void }> = ({ detail, onClose, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const { run, ssf_due: due } = detail;
  const [amount, setAmount] = useState(String(run.ssf_deposit_amount ?? due.total));
  const [date, setDate] = useState(run.ssf_deposit_date ?? nepalToday());
  const [reference, setReference] = useState(run.ssf_deposit_reference ?? '');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.recordSsfDeposit(run.id, { amount: Number(amount), deposit_date: date, reference }));
    if (res) onSaved();
  };
  return (
    <Modal open title="Social Security Fund Deposit" onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <p className="text-xs text-slate-600">Total due for this payroll: <strong>{fmtMoney(due.total, run.currency)}</strong></p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount Deposited" required error={fields.amount}>
            <input type="number" step="0.01" min="0.01" required className="crm-input w-full" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Deposit Date" required error={fields.deposit_date}>
            <input type="date" required max={nepalToday()} className="crm-input w-full" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Deposit Reference / Voucher No." required error={fields.reference}>
          <input className="crm-input w-full" required maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Save Deposit'}</button>
        </div>
      </form>
    </Modal>
  );
};

/** Records payment for one employee (`slip`) or everyone still pending in the run. */
const MarkPaidModal: React.FC<{ runId: string; slip?: PayrollRunDetail['payslips'][number]; onClose: () => void; onSaved: () => void }> = ({ runId, slip, onClose, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [ref, setRef] = useState('');
  const [method, setMethod] = useState('bank_transfer');
  const [date, setDate] = useState(nepalToday());
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const payment = { payment_reference: ref, payment_method: method, payment_date: date };
    const res = await submit(() =>
      slip ? hrApi.updatePayslipPayment(slip.id, { action: 'pay', ...payment }) : hrApi.advancePayrollRun(runId, { action: 'mark_paid', ...payment }),
    );
    if (res) onSaved();
  };
  return (
    <Modal open title={slip ? `Record Payment: ${slip.employee_name}` : 'Mark All Paid & Issue Payslips'} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <p className="text-xs text-slate-600">
          {slip
            ? <>Net salary: <strong>{fmtMoney(slip.net_salary, slip.currency)}</strong>. Make the transfer in your bank first, then record it here.</>
            : 'Records every pending payment under one reference. Payments on hold are skipped. Make the transfers in your bank first.'}
        </p>
        <Field label={slip ? 'Bank Transaction ID / Reference' : 'Bank Batch / Payment Reference'} required error={fields.payment_reference}>
          <input className="crm-input w-full" required value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. NIBL-BATCH-2082-09" />
        </Field>
        <Field label="Payment Method">
          <select className="crm-select w-full" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="cheque">Cheque</option>
            <option value="cash">Cash</option>
            <option value="other">Other</option>
          </select>
        </Field>
        <Field label="Payment Date" required error={fields.payment_date}>
          <input type="date" required max={nepalToday()} className="crm-input w-full" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Processing…' : slip ? 'Mark Paid & Issue Payslip' : 'Mark Paid & Generate PDFs'}</button>
        </div>
      </form>
    </Modal>
  );
};

const AdjustPayslipModal: React.FC<{ slip: PayrollRunDetail['payslips'][number]; onClose: () => void; onSaved: () => void }> = ({ slip, onClose, onSaved }) => {
  const { busy, error, submit } = useSubmit();
  const [bonus, setBonus] = useState(String(slip.bonus));
  const [incentive, setIncentive] = useState(String(slip.incentive));
  const [ot, setOt] = useState(String(slip.overtime_hours));
  const [absent, setAbsent] = useState(String(slip.absent_days));
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.adjustPayslip(slip.id, { bonus: Number(bonus), incentive: Number(incentive), overtime_hours: Number(ot), absent_days: Number(absent) }));
    if (res) onSaved();
  };
  return (
    <Modal open title={`Adjust Draft Payslip — ${slip.employee_name}`} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Bonus"><input type="number" min="0" className="crm-input w-full" value={bonus} onChange={(e) => setBonus(e.target.value)} /></Field>
          <Field label="Incentive"><input type="number" min="0" className="crm-input w-full" value={incentive} onChange={(e) => setIncentive(e.target.value)} /></Field>
          <Field label="Overtime Hours"><input type="number" min="0" step="0.5" className="crm-input w-full" value={ot} onChange={(e) => setOt(e.target.value)} /></Field>
          <Field label="Absent Days"><input type="number" min="0" step="0.5" className="crm-input w-full" value={absent} onChange={(e) => setAbsent(e.target.value)} /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Recalculating…' : 'Save & Recalculate'}</button>
        </div>
      </form>
    </Modal>
  );
};

const RequestIncentiveModal: React.FC<{
  progress: MyTargetProgress;
  onClose: () => void;
  onSubmitted: () => void;
}> = ({ progress, onClose, onSubmitted }) => {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setBusy(true);
      setError(null);
      await crmStore.createIncentiveRequest({
        periodMonth: progress.periodMonth,
        requestedAmountNpr: amount.trim() ? Number(amount) : null,
        note,
      });
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit incentive request.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`Request Incentive — ${progress.periodMonth}`} onClose={onClose} busy={busy}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <FormError message={error} />
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900 space-y-1">
          <div className="font-semibold">Monthly Target Met</div>
          <div>
            {progress.clientTarget > 0 && `Clients: ${progress.clientsAchieved}/${progress.clientTarget}`}
            {progress.clientTarget > 0 && progress.earningTargetNpr > 0 ? ' · ' : ''}
            {progress.earningTargetNpr > 0 &&
              `Earnings: ${formatCurrency(progress.earningAchievedNpr, CurrencyCode.NPR)} / ${formatCurrency(progress.earningTargetNpr, CurrencyCode.NPR)}`}
          </div>
        </div>
        <Field label="Requested Amount (NPR, optional)">
          <input
            type="number"
            min="0"
            className="crm-input w-full"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Leave blank for standard incentive"
          />
        </Field>
        <Field label="Note for Team Lead & HR">
          <textarea
            rows={3}
            className="crm-input w-full"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional summary of achieved target or remarks…"
          />
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">
            {busy ? 'Submitting…' : 'Submit to Team Lead'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
