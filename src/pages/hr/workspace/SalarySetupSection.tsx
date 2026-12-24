/** New employees whose salary or bank information HR still has to complete. */
import React from 'react';
import { Link } from 'react-router-dom';
import type { SalarySetupRow } from '@/lib/hrms/api';
import { Badge, Section } from '../recruitment/ui';

export const SalarySetupSection: React.FC<{ rows: SalarySetupRow[]; canEdit: boolean; onSetSalary: (row: SalarySetupRow) => void }> = ({ rows, canEdit, onSetSalary }) => {
  if (!rows.length) return null;
  const state = (missing: boolean) => <Badge tone={missing ? 'rose' : 'emerald'}>{missing ? 'Missing' : 'Done'}</Badge>;
  return (
    <Section title={`Salary Setup To Finish (${rows.length})`}>
      <p className="mb-3 text-xs text-slate-600">HR completes this within 7 days of the joining date. Finance cannot pay an employee until the salary is set.</p>
      <div className="overflow-x-auto -mx-4">
        <table className="crm-table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Joined</th>
              <th>Due</th>
              <th>Bank Details</th>
              <th>Bank Document</th>
              <th>Salary</th>
              {canEdit && <th className="text-right">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.profile_id}>
                <td>
                  <Link to={`/hr/directory/${r.profile_id}`} className="font-semibold text-slate-900 hover:text-blue-600">{r.employee_name}</Link>
                  <div className="text-[11px] text-slate-500">{r.department_code}{!r.has_pan && ' · no PAN on file'}</div>
                </td>
                <td className="font-mono text-xs">{r.joined_on ?? 'Not set'}</td>
                <td className="text-xs">
                  {r.due_on ? <><span className="font-mono">{r.due_on}</span> {r.overdue && <Badge tone="rose">Overdue</Badge>}</> : '—'}
                </td>
                <td>{state(r.missing.includes('bank_details'))}</td>
                <td>{state(r.missing.includes('bank_document'))}</td>
                <td>{state(r.missing.includes('salary'))}</td>
                {canEdit && (
                  <td className="text-right">
                    <div className="inline-flex gap-1.5">
                      {r.missing.includes('bank_details') && <Link to={`/hr/directory/${r.profile_id}?tab=personal`} className="crm-btn-secondary h-7 px-2 text-[11px]">Add Bank Details</Link>}
                      {r.missing.includes('bank_document') && <Link to={`/hr/directory/${r.profile_id}?tab=documents`} className="crm-btn-secondary h-7 px-2 text-[11px]">Upload Document</Link>}
                      {r.missing.includes('salary') && <button type="button" onClick={() => onSetSalary(r)} className="crm-btn-primary h-7 px-2 text-[11px]">Set Salary</button>}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
};
