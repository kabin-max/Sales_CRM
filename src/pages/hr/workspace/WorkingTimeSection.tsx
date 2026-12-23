import React, { useEffect, useState } from 'react';
import { useToast } from '@/context/ToastContext';
import { hrApi } from '@/lib/hrms/api';
import { ErrorState, Field, FormError, Section, fmtDate, useHrLoad, useSubmit } from '../recruitment/ui';

/** A department's office hours and overtime limit, set by its team lead. */
export const WorkingTimeSection: React.FC<{ department: string }> = ({ department }) => {
  const { showToast } = useToast();
  const { data, error: loadError, reload } = useHrLoad(() => hrApi.workingTime(department), [department]);
  const { busy, error, fields, submit } = useSubmit();
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [limit, setLimit] = useState('');

  useEffect(() => {
    if (!data) return;
    setStart(data.work_start_time);
    setEnd(data.work_end_time);
    setLimit(String(data.stipend_after_hours));
  }, [data]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const saved = await submit(() =>
      hrApi.saveWorkingTime({ department_code: department, work_start_time: start, work_end_time: end, stipend_after_hours: Number(limit) }),
    );
    if (saved) showToast('Working time saved. It applies from today.', 'success');
  };

  return (
    <Section title="Working Time">
      {loadError ? (
        <ErrorState message={loadError} onRetry={reload} />
      ) : !data ? (
        <div className="h-10 crm-skeleton" aria-busy="true" />
      ) : (
        <form onSubmit={save} className="space-y-3">
          <FormError message={error} />
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4">
            <Field label="Start time" error={fields.work_start_time}>
              <input type="time" required className="crm-input w-full" value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field label="End time" error={fields.work_end_time}>
              <input type="time" required className="crm-input w-full" value={end} onChange={(e) => setEnd(e.target.value)} />
            </Field>
            <Field label="Overtime after (hours a day)" error={fields.stipend_after_hours}>
              <input type="number" required min="1" max="16" step="0.25" className="crm-input w-full" value={limit} onChange={(e) => setLimit(e.target.value)} />
            </Field>
            <button type="submit" disabled={busy} className="crm-btn-primary h-9">
              {busy ? 'Saving…' : 'Save working time'}
            </button>
          </div>
          <p className="text-xs text-slate-500">
            {data.effective_from
              ? `In force since ${fmtDate(data.effective_from)}${data.updated_by_name ? `, set by ${data.updated_by_name}` : ''}.`
              : 'This department uses the company default.'}{' '}
            Changes apply from today; days already worked keep their overtime.
          </p>
        </form>
      )}
    </Section>
  );
};
