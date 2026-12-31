import React, { useState } from 'react';
import { CalendarBlank } from '@phosphor-icons/react';
import { getKathmanduDateString } from '@/lib/formatters';

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

function label(value: string): string {
  const [date, time] = value.split('T');
  const [h, m] = time.split(':');
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(
    new Date(`${date}T12:00:00Z`)
  );
  return `${day}, ${Number(h) % 12 || 12}:${m} ${Number(h) < 12 ? 'AM' : 'PM'}`;
}

export interface DateTimePickerProps {
  /** `YYYY-MM-DDTHH:mm`, or empty. */
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
}

/** Date and time that are only taken over when the person presses Select. */
export const DateTimePicker: React.FC<DateTimePickerProps> = ({
  value,
  onChange,
  label: name,
  placeholder = 'Choose date & time',
}) => {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [hour, setHour] = useState(10);
  const [minute, setMinute] = useState('00');
  const [half, setHalf] = useState<'AM' | 'PM'>('AM');

  const toggle = () => {
    if (!open) {
      const [d, t] = (value || `${getKathmanduDateString()}T10:00`).split('T');
      const h = Number(t.slice(0, 2));
      setDate(d);
      setHour(h % 12 || 12);
      setMinute(t.slice(3, 5));
      setHalf(h < 12 ? 'AM' : 'PM');
    }
    setOpen(!open);
  };

  const select = () => {
    const h = (hour % 12) + (half === 'PM' ? 12 : 0);
    onChange(`${date}T${String(h).padStart(2, '0')}:${minute}`);
    setOpen(false);
  };

  return (
    <div>
      <button
        type="button"
        className="crm-input flex w-full items-center gap-1.5 text-left text-xs"
        aria-label={value ? `${name}: ${label(value)}` : name}
        aria-expanded={open}
        onClick={toggle}
      >
        <CalendarBlank aria-hidden="true" size={13} className="shrink-0 text-slate-500" />
        <span className={`truncate ${value ? 'text-slate-900' : 'text-slate-500'}`}>{value ? label(value) : placeholder}</span>
      </button>
      {open && (
        <div role="group" aria-label={name} className="mt-1 space-y-2 rounded-lg border border-slate-200 bg-white p-2 shadow-sm">
          <input
            type="date"
            className="crm-input w-full text-xs"
            aria-label="Date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
          <div className="grid grid-cols-3 gap-1">
            <select className="crm-input px-1 text-xs" aria-label="Hour" value={hour} onChange={(event) => setHour(Number(event.target.value))}>
              {HOURS.map((h) => (
                <option key={h} value={h}>{h}</option>
              ))}
            </select>
            <select className="crm-input px-1 text-xs" aria-label="Minute" value={minute} onChange={(event) => setMinute(event.target.value)}>
              {(MINUTES.includes(minute) ? MINUTES : [minute, ...MINUTES]).map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <select className="crm-input px-1 text-xs" aria-label="AM or PM" value={half} onChange={(event) => setHalf(event.target.value as 'AM' | 'PM')}>
              <option value="AM">AM</option>
              <option value="PM">PM</option>
            </select>
          </div>
          <div className="flex justify-end gap-1.5">
            {value && (
              <button type="button" className="crm-btn-ghost text-[11px]" onClick={() => { onChange(''); setOpen(false); }}>
                Clear
              </button>
            )}
            <button type="button" className="crm-btn-secondary text-[11px]" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="button" className="crm-btn-primary text-[11px]" onClick={select} disabled={!date}>
              Select
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
