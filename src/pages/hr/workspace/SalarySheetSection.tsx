/** Finance's monthly salary sheet: every employee, their pay for the month, and payment of the selected ones. */
import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CurrencyDollar, DownloadSimple, PencilSimple } from '@phosphor-icons/react';
import { useToast } from '@/context/ToastContext';
import { hrApi, type BankDetail, type SalarySheetRow } from '@/lib/hrms/api';
import { Badge, Empty, ErrorState, Field, FormError, Loading, Modal, Section, fmtMoney, nepalToday, useHrLoad, useSubmit } from '../recruitment/ui';

export const PAYMENT_METHOD_LABELS: Record<string, string> = { bank_transfer: 'Bank transfer', cheque: 'Cheque', cash: 'Cash', other: 'Other' };

export const nepalDate = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' });

const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const STATE_BADGE: Record<SalarySheetRow['state'], { label: string; tone: 'neutral' | 'amber' | 'emerald' | 'rose' }> = {
  due: { label: 'To pay', tone: 'amber' },
  on_hold: { label: 'On hold', tone: 'rose' },
  paid: { label: 'Paid', tone: 'emerald' },
  nothing_due: { label: 'Nothing to pay', tone: 'neutral' },
  no_salary: { label: 'No salary set', tone: 'neutral' },
};

const totalNet = (rows: SalarySheetRow[]) => rows.reduce((sum, r) => sum + (r.figures?.net_salary ?? 0), 0);

export const SalarySheetSection: React.FC<{ onDownload: (payslipId: string) => void; onChanged: () => void }> = ({ onDownload, onChanged }) => {
  const { showToast } = useToast();
  const thisMonth = nepalToday().slice(0, 7);
  const [monthKey, setMonthKey] = useState(thisMonth);
  const [year, month] = monthKey.split('-').map(Number);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [paying, setPaying] = useState<SalarySheetRow[] | null>(null);
  const [holding, setHolding] = useState<SalarySheetRow | null>(null);
  const [adjusting, setAdjusting] = useState<SalarySheetRow | null>(null);
  const [bank, setBank] = useState<{ monthKey: string; rows: Map<string, BankDetail> } | null>(null);
  const [bankBusy, setBankBusy] = useState(false);

  const load = useHrLoad(async () => ({ monthKey, sheet: await hrApi.salarySheet(year, month) }), [monthKey]);
  // Ignore the previous month's rows while another month is loading.
  const sheet = load.data?.monthKey === monthKey ? load.data.sheet : null;

  const payable = sheet?.rows.filter((r) => r.state === 'due' && r.figures) ?? [];
  // Everyone still to be paid starts selected; later reloads keep the choices made.
  const preselected = useRef<string | null>(null);
  useEffect(() => {
    if (!sheet || preselected.current === monthKey) return;
    preselected.current = monthKey;
    setSelected(new Set(sheet.rows.filter((r) => r.state === 'due' && r.figures).map((r) => r.profile_id)));
  }, [sheet, monthKey]);

  const chosen = payable.filter((r) => selected.has(r.profile_id));
  const canPay = Boolean(sheet?.can.pay && sheet.config_ready);
  const bankRows = bank?.monthKey === monthKey ? bank.rows : null;
  const currency = payable[0]?.figures?.currency ?? 'NPR';

  const done = (message: string) => {
    setPaying(null);
    setHolding(null);
    setAdjusting(null);
    showToast(message, 'success');
    load.reload();
    onChanged();
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const toggleBank = async () => {
    if (bankRows) return setBank(null);
    try {
      setBankBusy(true);
      const rows = await hrApi.salarySheetBankDetails(year, month);
      setBank({ monthKey, rows: new Map(rows.map((r) => [r.profile_id, r])) });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load bank details.', 'error');
    } finally {
      setBankBusy(false);
    }
  };

  const release = async (row: SalarySheetRow) => {
    try {
      await hrApi.holdSalary({ year, month, profile_id: row.profile_id, hold: false });
      done('Payment released');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to release the payment.', 'error');
    }
  };

  return (
    <Section
      title="Employee Salaries"
      actions={
        <>
          <input
            type="month"
            aria-label="Salary month"
            className="crm-input h-8"
            max={thisMonth}
            value={monthKey}
            onChange={(e) => /^\d{4}-\d{2}$/.test(e.target.value) && setMonthKey(e.target.value)}
          />
          {sheet?.can.view_bank_details && (
            <button type="button" disabled={bankBusy} onClick={toggleBank} className="crm-btn-secondary h-8" title="Each opening is recorded in the access log">
              {bankRows ? 'Hide Bank Details' : bankBusy ? 'Loading…' : 'Show Bank Details'}
            </button>
          )}
          {sheet?.can.pay && (
            <button type="button" disabled={!canPay || !chosen.length} onClick={() => setPaying(chosen)} className="crm-btn-primary h-8">
              <CurrencyDollar size={14} weight="bold" /> Pay Selected ({chosen.length})
            </button>
          )}
        </>
      }
    >
      {load.error ? (
        <ErrorState message={load.error} onRetry={load.reload} />
      ) : !sheet ? (
        <Loading rows={5} />
      ) : (
        <div className="space-y-3">
          {!sheet.config_ready && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
              Amounts appear and salaries can be paid once the tax slabs and SSF rates are confirmed in <strong>Nepal Tax &amp; SSF Config</strong>.
            </div>
          )}
          {sheet.in_progress && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
              {monthName(monthKey)} is not over. Absences are counted up to today, so net pay can still change.
            </div>
          )}
          {sheet.config_ready && (
            <p className="text-xs text-slate-600">
              {sheet.rows.filter((r) => r.state === 'paid').length} paid · {payable.length} to pay
              {sheet.can.pay && chosen.length > 0 && <> · Selected total: <strong>{fmtMoney(totalNet(chosen), currency)}</strong></>}
            </p>
          )}
          {!sheet.rows.length ? (
            <Empty title="No employees for this month" />
          ) : (
            <div className="overflow-x-auto -mx-4">
              <table className="crm-table">
                <thead>
                  <tr>
                    {sheet.can.pay && (
                      <th>
                        <input
                          type="checkbox"
                          aria-label="Select everyone to pay"
                          disabled={!canPay || !payable.length}
                          checked={payable.length > 0 && chosen.length === payable.length}
                          onChange={(e) => setSelected(new Set(e.target.checked ? payable.map((r) => r.profile_id) : []))}
                        />
                      </th>
                    )}
                    <th>Employee</th>
                    {bankRows && <><th>Bank Account</th><th>PAN / SSF No.</th></>}
                    <th>Unpaid Days</th>
                    <th>Gross</th>
                    <th>SSF</th>
                    <th>Tax (TDS)</th>
                    <th>Total Deductions</th>
                    <th>Net Pay</th>
                    <th>Status</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sheet.rows.map((r) => {
                    const f = r.figures;
                    const money = (n: number | undefined) => (f && n !== undefined ? fmtMoney(n, f.currency) : '—');
                    const open = r.state === 'due' || r.state === 'on_hold' || r.state === 'nothing_due';
                    return (
                      <tr key={r.profile_id}>
                        {sheet.can.pay && (
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select ${r.employee_name}`}
                              disabled={!canPay || r.state !== 'due'}
                              checked={r.state === 'due' && selected.has(r.profile_id)}
                              onChange={() => toggle(r.profile_id)}
                            />
                          </td>
                        )}
                        <td>
                          <Link to={`/hr/directory/${r.profile_id}`} className="font-semibold text-slate-900 hover:text-blue-600">{r.employee_name}</Link>
                          <div className="text-[11px] text-slate-500">{r.department_name}</div>
                          {r.joined_on && r.state !== 'paid' && <div className="text-[11px] text-amber-700">Joined {r.joined_on}: earlier days are not deducted</div>}
                          {!r.has_bank_account && r.state === 'due' && <div className="text-[11px] text-rose-600">No bank account on file</div>}
                        </td>
                        {bankRows && <BankCells detail={bankRows.get(r.profile_id)} />}
                        <td className="text-xs tabular-nums">{f ? f.absent_days + f.unpaid_leave_days : '—'}</td>
                        <td className="text-xs tabular-nums">{money(f?.gross_salary)}</td>
                        <td className="text-xs tabular-nums">{money(f?.ssf_employee)}</td>
                        <td className="text-xs tabular-nums">{money(f?.income_tax)}</td>
                        <td className="text-xs tabular-nums">{money(f?.total_deductions)}</td>
                        <td className="text-xs font-bold tabular-nums">{money(f?.net_salary)}</td>
                        <td className="text-xs">
                          <Badge tone={STATE_BADGE[r.state].tone}>{STATE_BADGE[r.state].label}</Badge>
                          {r.payment && (
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {[r.payment.paid_at && nepalDate(r.payment.paid_at), PAYMENT_METHOD_LABELS[r.payment.payment_method ?? ''], r.payment.payment_reference].filter(Boolean).join(' · ')}
                            </div>
                          )}
                          {r.hold_note && <div className="mt-0.5 text-[11px] text-slate-500">{r.hold_note}</div>}
                          {r.adjustment && r.state !== 'paid' && (
                            <div className="mt-0.5 text-[11px] text-slate-500">Changed by HR{r.adjustment.note ? `: ${r.adjustment.note}` : ''}</div>
                          )}
                        </td>
                        <td className="text-right">
                          <div className="inline-flex gap-1.5">
                            {canPay && r.state === 'due' && (
                              <button type="button" onClick={() => setPaying([r])} className="crm-btn-primary h-7 px-2 text-[11px]">Pay</button>
                            )}
                            {sheet.can.pay && r.state === 'due' && (
                              <button type="button" onClick={() => setHolding(r)} className="crm-btn-secondary h-7 px-2 text-[11px]">Hold</button>
                            )}
                            {sheet.can.pay && r.state === 'on_hold' && (
                              <button type="button" onClick={() => release(r)} className="crm-btn-secondary h-7 px-2 text-[11px]">Release</button>
                            )}
                            {sheet.can.adjust && open && f && (
                              <button type="button" onClick={() => setAdjusting(r)} className="crm-btn-secondary h-7 px-2 text-[11px]">
                                <PencilSimple size={12} /> Change This Month
                              </button>
                            )}
                            {r.payment && (
                              <button type="button" onClick={() => onDownload(r.payment!.payslip_id)} className="crm-btn-secondary h-7 px-2 text-[11px]">
                                <DownloadSimple size={12} /> PDF
                              </button>
                            )}
                          </div>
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

      {paying && <PayModal year={year} month={month} label={monthName(monthKey)} rows={paying} onClose={() => setPaying(null)} onSaved={() => done('Payment recorded and payslips issued')} />}
      {holding && <HoldModal year={year} month={month} row={holding} onClose={() => setHolding(null)} onSaved={() => done('Payment put on hold')} />}
      {adjusting && <AdjustModal year={year} month={month} label={monthName(monthKey)} row={adjusting} onClose={() => setAdjusting(null)} onSaved={() => done('Salary updated for this month')} />}
    </Section>
  );
};

export const BankCells: React.FC<{ detail: BankDetail | undefined }> = ({ detail }) => (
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

interface MonthModalProps {
  year: number;
  month: number;
  onClose: () => void;
  onSaved: () => void;
}

const ModalButtons: React.FC<{ busy: boolean; label: string; onClose: () => void }> = ({ busy, label, onClose }) => (
  <div className="flex justify-end gap-2">
    <button type="button" onClick={onClose} disabled={busy} className="crm-btn-secondary">Cancel</button>
    <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : label}</button>
  </div>
);

const PayModal: React.FC<MonthModalProps & { label: string; rows: SalarySheetRow[] }> = ({ year, month, label, rows, onClose, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [reference, setReference] = useState('');
  const [method, setMethod] = useState('bank_transfer');
  const [date, setDate] = useState(nepalToday());
  const one = rows.length === 1 ? rows[0] : null;
  const noBank = method === 'bank_transfer' ? rows.filter((r) => !r.has_bank_account) : [];
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() =>
      hrApi.paySalaries({
        year,
        month,
        employees: rows.map((r) => ({ profile_id: r.profile_id, net_salary: r.figures!.net_salary })),
        payment_reference: reference,
        payment_method: method,
        payment_date: date,
      }),
    );
    if (res) onSaved();
  };
  return (
    <Modal open title={one ? `Pay ${one.employee_name}: ${label}` : `Pay ${rows.length} Employees: ${label}`} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <p className="text-xs text-slate-600">
          Total net salary: <strong>{fmtMoney(totalNet(rows), rows[0].figures!.currency)}</strong>. Make the transfer in your bank first, then record it here. Each employee gets their payslip.
        </p>
        {noBank.length > 0 && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            No bank account on file: {noBank.map((r) => r.employee_name).join(', ')}.
          </p>
        )}
        <Field label="Bank Batch / Payment Reference" required error={fields.payment_reference}>
          <input className="crm-input w-full" required maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Payment Method">
            <select className="crm-select w-full" value={method} onChange={(e) => setMethod(e.target.value)}>
              {Object.entries(PAYMENT_METHOD_LABELS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </Field>
          <Field label="Payment Date" required error={fields.payment_date}>
            <input type="date" required max={nepalToday()} className="crm-input w-full" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <ModalButtons busy={busy} label="Record Payment" onClose={onClose} />
      </form>
    </Modal>
  );
};

const HoldModal: React.FC<MonthModalProps & { row: SalarySheetRow }> = ({ year, month, row, onClose, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const [note, setNote] = useState('');
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await submit(() => hrApi.holdSalary({ year, month, profile_id: row.profile_id, hold: true, note }))) onSaved();
  };
  return (
    <Modal open title={`Hold Payment: ${row.employee_name}`} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <Field label="Reason (not shown to the employee)" required error={fields.note}>
          <input className="crm-input w-full" required maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Bank account number needs checking" />
        </Field>
        <ModalButtons busy={busy} label="Put on Hold" onClose={onClose} />
      </form>
    </Modal>
  );
};

const AdjustModal: React.FC<MonthModalProps & { label: string; row: SalarySheetRow }> = ({ year, month, label, row, onClose, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  const text = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));
  const [form, setForm] = useState({
    bonus: text(row.adjustment?.bonus),
    incentive: text(row.adjustment?.incentive),
    absent_days: text(row.adjustment?.absent_days),
    unpaid_leave_days: text(row.adjustment?.unpaid_leave_days),
    note: row.adjustment?.note ?? '',
  });
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });
  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await submit(() => hrApi.adjustSalary({ year, month, profile_id: row.profile_id, ...form }))) onSaved();
  };
  const number = (key: 'bonus' | 'incentive' | 'absent_days' | 'unpaid_leave_days', label2: string, step: string) => (
    <Field label={label2} error={fields[key]}>
      <input type="number" min="0" step={step} className="crm-input w-full" value={form[key]} onChange={set(key)} placeholder={`Now ${row.figures![key]}`} />
    </Field>
  );
  return (
    <Modal open title={`Change ${label} Only: ${row.employee_name}`} onClose={onClose} busy={busy}>
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <p className="text-xs text-slate-600">For this month only. Leave a field empty to use the salary structure and attendance.</p>
        <div className="grid grid-cols-2 gap-3">
          {number('bonus', 'Bonus', '0.01')}
          {number('incentive', 'Incentive', '0.01')}
          {number('absent_days', 'Absent Days', '0.5')}
          {number('unpaid_leave_days', 'Unpaid Leave Days', '0.5')}
        </div>
        <Field label="Note for Finance" error={fields.note}>
          <input className="crm-input w-full" maxLength={500} value={form.note} onChange={set('note')} />
        </Field>
        <ModalButtons busy={busy} label="Save" onClose={onClose} />
      </form>
    </Modal>
  );
};
