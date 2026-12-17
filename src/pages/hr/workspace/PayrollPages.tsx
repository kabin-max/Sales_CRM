import React, { useState } from 'react';
import { CheckCircle, CurrencyDollar, DownloadSimple, PencilSimple, Plus } from '@phosphor-icons/react';
import { useToast } from '@/context/ToastContext';
import { base64ToBlobUrl, hrApi, type PayrollConfig, type PayrollRunDetail, type Person, type TaxSlab } from '@/lib/hrms/api';
import { Badge, Empty, ErrorState, Field, FormError, Loading, Modal, PageHeader, Section, fmtMoney, nepalToday, useHrLoad, useSubmit } from '../recruitment/ui';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const MyPayslipsPage: React.FC = () => {
  const { showToast } = useToast();
  const load = useHrLoad(() => hrApi.myPayslips(), []);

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
      <PageHeader title="My Payslips" subtitle="Approved and paid monthly payslips in NPR." />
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
                      <button type="button" onClick={() => download(s.id)} className="crm-btn-secondary h-7 px-2.5 text-[11px]">
                        <DownloadSimple size={12} /> Download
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
  );
};

export const HrPayrollPage: React.FC = () => {
  const { showToast } = useToast();
  const today = nepalToday();
  const [tab, setTab] = useState<'runs' | 'salaries' | 'config'>('runs');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [genOpen, setGenOpen] = useState(false);
  const [salaryPerson, setSalaryPerson] = useState<string | null>(null);
  const [payModal, setPayModal] = useState(false);
  const [adjustSlip, setAdjustSlip] = useState<PayrollRunDetail['payslips'][number] | null>(null);

  const load = useHrLoad(async () => {
    const me = await hrApi.me();
    const [config, runs, salaries, people] = await Promise.all([
      hrApi.payrollConfig(),
      hrApi.payrollRuns(),
      hrApi.salaryStructures(),
      me.can.administer_hr || me.can.finance || me.can.admin ? hrApi.people() : Promise.resolve([] as Person[]),
    ]);
    const activeId = selectedRunId ?? runs[0]?.id ?? null;
    const runDetail = activeId ? await hrApi.payrollRun(activeId).catch(() => null) : null;
    return { me, config, runs, salaries, people, runDetail };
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

  const runAction = async (runId: string, action: 'hr_verify' | 'finance_approve' | 'return_to_draft' | 'cancel') => {
    try {
      await hrApi.advancePayrollRun(runId, { action });
      showToast('Payroll status updated', 'success');
      load.reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    }
  };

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

      <div className="flex gap-1 border-b border-slate-200 pb-px">
        {([
          ['runs', 'Payroll Runs'],
          ['salaries', 'Salary Structures'],
          ['config', 'Nepal Tax & SSF Config'],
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
                      <CurrencyDollar size={13} weight="bold" /> Process Payment &amp; Issue Payslips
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
              <div className="overflow-x-auto -mx-4">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Days (P / PL / UL+Abs)</th>
                      <th>Gross</th>
                      <th>SSF (Emp / Er)</th>
                      <th>Tax (TDS)</th>
                      <th>Unpaid Ded</th>
                      <th>Net Pay</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {load.data.runDetail.payslips.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <div className="font-semibold text-slate-900">{s.employee_name}</div>
                          <div className="text-[11px] text-slate-500">{s.department_name}</div>
                        </td>
                        <td className="text-xs tabular-nums">{s.present_days} / {s.paid_leave_days} / {s.unpaid_leave_days + s.absent_days}</td>
                        <td className="text-xs tabular-nums">{fmtMoney(s.gross_salary, s.currency)}</td>
                        <td className="text-xs tabular-nums">{fmtMoney(s.ssf_employee, s.currency)} / {fmtMoney(s.ssf_employer, s.currency)}</td>
                        <td className="text-xs tabular-nums">{fmtMoney(s.income_tax, s.currency)}</td>
                        <td className="text-xs tabular-nums">{fmtMoney(s.unpaid_leave_deduction, s.currency)}</td>
                        <td className="text-xs font-bold tabular-nums">{fmtMoney(s.net_salary, s.currency)}</td>
                        <td className="text-right">
                          <div className="inline-flex gap-1.5">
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
            showToast('Payroll marked paid and payslips issued', 'success');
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

const MarkPaidModal: React.FC<{ runId: string; onClose: () => void; onSaved: () => void }> = ({ runId, onClose, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [ref, setRef] = useState('');
  const [method, setMethod] = useState('bank_transfer');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() => hrApi.advancePayrollRun(runId, { action: 'mark_paid', payment_reference: ref, payment_method: method }));
    if (res) onSaved();
  };
  return (
    <Modal open title="Confirm Salary Payment & Issue Payslips" onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Bank Batch / Payment Reference" required error={fields.payment_reference}>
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
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Processing…' : 'Mark Paid & Generate PDFs'}</button>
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
