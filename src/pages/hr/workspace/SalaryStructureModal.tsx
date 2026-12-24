/** HR sets or edits an employee's salary structure. */
import React, { useState } from 'react';
import { hrApi, type SalarySetupRow, type SalaryStructure } from '@/lib/hrms/api';
import { Field, FormError, Modal, fmtMoney, nepalToday, useSubmit } from '../recruitment/ui';

export const SalaryStructureModal: React.FC<{
  profileId: string;
  employeeName: string;
  current: SalaryStructure | null;
  joinedOn?: string | null;
  offer?: SalarySetupRow['offer'];
  onClose: () => void;
  onSaved: () => void;
}> = ({ profileId, employeeName, current, joinedOn, offer, onClose, onSaved }) => {
  const { busy, error, fields, submit } = useSubmit();
  // A first salary counts from the joining date, so the first month can be paid.
  const [effectiveFrom, setEffectiveFrom] = useState((!current && joinedOn) || nepalToday());
  const [basic, setBasic] = useState(String(current?.basic_salary ?? offer?.basic_salary ?? ''));
  const [hra, setHra] = useState(String(current?.house_rent_allowance ?? 0));
  const [transport, setTransport] = useState(String(current?.transport_allowance ?? 0));
  const [otRate, setOtRate] = useState(String(current?.overtime_hourly_rate ?? 0));
  const [bonus, setBonus] = useState(String(current?.default_bonus ?? 0));
  const [incentive, setIncentive] = useState(String(current?.default_incentive ?? 0));
  const [reason, setReason] = useState('');
  const currency = current?.currency ?? offer?.currency ?? 'NPR';
  const allowances = current?.other_allowances ?? offer?.allowances ?? [];

  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submit(() =>
      hrApi.saveSalaryStructure(profileId, {
        effective_from: effectiveFrom,
        currency,
        basic_salary: Number(basic),
        house_rent_allowance: Number(hra),
        transport_allowance: Number(transport),
        overtime_hourly_rate: Number(otRate),
        default_bonus: Number(bonus),
        default_incentive: Number(incentive),
        // Not edited here, so kept as they are.
        other_allowances: allowances,
        custom_deductions: current?.custom_deductions ?? [],
        revision_reason: reason || null,
      }),
    );
    if (res) onSaved();
  };
  const amount = (label: string, value: string, set: (v: string) => void) => (
    <Field label={label}>
      <input type="number" min="0" step="0.01" className="crm-input w-full" value={value} onChange={(e) => set(e.target.value)} />
    </Field>
  );

  return (
    <Modal open title={`Salary Structure: ${employeeName}`} onClose={onClose} busy={busy} size="lg">
      <form onSubmit={handle} className="space-y-3">
        <FormError message={error} />
        <p className="text-xs text-slate-600">
          Used every month from this date until you change it. A month is paid at the salary in force on its last day.
          {!current && offer && ' Filled in from the accepted offer; check it before saving.'}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Effective from" required error={fields.effective_from}>
            <input type="date" className="crm-input w-full" required value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          </Field>
          <Field label={`Basic salary (${currency})`} required error={fields.basic_salary}>
            <input type="number" min="0" step="0.01" className="crm-input w-full" required value={basic} onChange={(e) => setBasic(e.target.value)} />
          </Field>
          {amount('House rent allowance', hra, setHra)}
          {amount('Transport allowance', transport, setTransport)}
          {amount('Overtime hourly rate (0 = auto)', otRate, setOtRate)}
          {amount('Default monthly bonus', bonus, setBonus)}
          {amount('Default monthly incentive', incentive, setIncentive)}
          <Field label="Revision reason">
            <input className="crm-input w-full" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Annual appraisal revision" />
          </Field>
        </div>
        {allowances.length > 0 && (
          <p className="text-xs text-slate-600">Also included each month: {allowances.map((a) => `${a.name} ${fmtMoney(Number(a.amount), currency)}`).join(', ')}.</p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="crm-btn-secondary">Cancel</button>
          <button type="submit" disabled={busy} className="crm-btn-primary">{busy ? 'Saving…' : 'Save Salary Structure'}</button>
        </div>
      </form>
    </Modal>
  );
};
