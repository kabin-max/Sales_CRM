/**
 * Recruitment UI kit: built only from the CRM's existing design-system classes
 * (crm-card, crm-badge-*, crm-btn-*, crm-modal…), so these screens look like
 * the rest of the portal.
 */
import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { X } from '@phosphor-icons/react';
import { FormAlert, FormAlertSlotContext } from '@/components/common/FormAlert';
import { HRMS_UPDATED_EVENT, HrClientError, STATUS_LABELS, type HrMe, type Person, type PipelineStatus } from '@/lib/hrms/api';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

// ---- formatting ---------------------------------------------------------------

export function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = value.length === 10 ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function fmtDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function fmtTime(hhmm: string | null | undefined): string {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function fmtMoney(amount: number | null | undefined, currency = 'NPR'): string {
  if (amount === null || amount === undefined) return '—';
  return `${currency} ${amount.toLocaleString('en-IN')}`;
}

export function errorText(err: unknown): string {
  if (err instanceof HrClientError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Try again.';
}

export function fieldErrorsOf(err: unknown): Record<string, string> {
  return err instanceof HrClientError ? err.fieldErrors : {};
}

/** Nepal (UTC+05:45) calendar date: interview dates are stored in Nepal time. */
export function nepalToday(offsetDays = 0): string {
  return new Date(Date.now() + 345 * 60_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

// ---- status badges -------------------------------------------------------------

const STATUS_TONE: Record<PipelineStatus, string> = {
  applied: 'crm-badge-neutral',
  under_screening: 'crm-badge-blue',
  shortlisted: 'crm-badge-blue',
  interview_scheduled: 'crm-badge-blue',
  interview_completed: 'crm-badge-blue',
  pending_evaluation: 'crm-badge-amber',
  recommended: 'crm-badge-amber',
  pending_final_approval: 'crm-badge-amber',
  selected: 'crm-badge-emerald',
  offer_sent: 'crm-badge-emerald',
  offer_accepted: 'crm-badge-emerald',
  hired: 'crm-badge-emerald',
  rejected: 'crm-badge-rose',
  withdrawn: 'crm-badge-neutral',
  on_hold: 'crm-badge-amber',
  offer_declined: 'crm-badge-rose',
};

export const StatusBadge: React.FC<{ status: PipelineStatus }> = ({ status }) => (
  <span className={`crm-badge ${STATUS_TONE[status]}`}>{STATUS_LABELS[status]}</span>
);

export const Badge: React.FC<{ tone?: 'neutral' | 'blue' | 'amber' | 'emerald' | 'rose'; children: React.ReactNode }> = ({ tone = 'neutral', children }) => (
  <span className={`crm-badge crm-badge-${tone}`}>{children}</span>
);

// ---- data loading ----------------------------------------------------------------

/** Loads data, reloads after any HRMS change in this tab, and exposes errors. */
/** `pageKey`: show what this list had last time while it is read again. Not for forms. */
export function useHrLoad<T>(load: () => Promise<T>, deps: React.DependencyList, pageKey?: string): {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
  setData: (d: T) => void;
} {
  const mount = useId();
  const key = pageKey ? `hr:${pageKey}:${JSON.stringify(deps)}` : null;
  const [kept, setKept] = usePageState<T | null>(key ?? mount, null);
  const [fresh, setFresh] = useState<T | null>(null);
  const [loading, setLoading] = usePageLoading(key ?? mount);
  const data = key ? kept : fresh;
  const setData: (d: T) => void = key ? setKept : setFresh;
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);

  const reload = useCallback(() => {
    const n = ++seq.current;
    setLoading(true);
    run()
      .then((d) => {
        if (n !== seq.current) return;
        setData(d);
        setError(null);
      })
      .catch((err) => {
        if (n !== seq.current) return;
        setError(errorText(err));
      })
      .finally(() => {
        if (n === seq.current) setLoading(false);
      });
  }, [run, setData, setLoading]);

  useEffect(() => {
    reload();
    const onChange = () => reload();
    window.addEventListener(HRMS_UPDATED_EVENT, onChange);
    return () => window.removeEventListener(HRMS_UPDATED_EVENT, onChange);
  }, [reload]);

  return { data, error, loading, reload, setData };
}

// ---- who am I -------------------------------------------------------------------

export interface RecruitmentSession {
  me: HrMe;
  people: Person[];
  personName: (id: string | null | undefined) => string;
}

export const RecruitmentContext = createContext<RecruitmentSession | null>(null);

export function useRecruitment(): RecruitmentSession {
  const ctx = useContext(RecruitmentContext);
  if (!ctx) throw new Error('useRecruitment must be used inside the recruitment layout');
  return ctx;
}

// ---- layout pieces --------------------------------------------------------------

export const PageHeader: React.FC<{ title: string; subtitle?: string; actions?: React.ReactNode; showTitle?: boolean }> = ({
  title,
  subtitle,
  actions,
  showTitle = false,
}) => {
  if (!showTitle && !subtitle && !actions) return null;
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="min-w-0">
        {showTitle && <h2 className="font-display text-lg font-bold text-slate-900 truncate">{title}</h2>}
        {subtitle && <p className={`text-xs text-slate-500 ${showTitle ? 'mt-0.5' : ''}`}>{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
};

export const Loading: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div className="p-4 space-y-2.5" aria-busy="true">
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="h-10 crm-skeleton" />
    ))}
  </div>
);

export const ErrorState: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div className="crm-empty" role="alert">
    <p className="text-xs font-medium text-rose-600">{message}</p>
    {onRetry && (
      <button type="button" onClick={onRetry} className="crm-btn-secondary mt-3">
        Retry
      </button>
    )}
  </div>
);

export const Empty: React.FC<{ icon?: React.ReactNode; title: string; hint?: string; action?: React.ReactNode }> = ({ icon, title, hint, action }) => (
  <div className="crm-empty">
    {icon}
    <p className="text-xs font-semibold text-slate-700">{title}</p>
    {hint && <p className="text-[11px] text-slate-500 mt-1 max-w-sm text-center">{hint}</p>}
    {action && <div className="mt-3">{action}</div>}
  </div>
);

export const Section: React.FC<{ title: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }> = ({ title, actions, children, className = '' }) => (
  <section className={`crm-card overflow-hidden ${className}`}>
    <div className="crm-section-header">
      <h3 className="crm-section-title">{title}</h3>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
    <div className="p-4">{children}</div>
  </section>
);

export const KeyValue: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="min-w-0">
    <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{label}</dt>
    <dd className="mt-0.5 text-xs text-slate-800 break-words">{children || '—'}</dd>
  </div>
);

// ---- forms -----------------------------------------------------------------------

export const Field: React.FC<{ label: string; error?: string; hint?: string; required?: boolean; children: React.ReactNode; className?: string }> = ({
  label,
  error,
  hint,
  required,
  children,
  className = '',
}) => (
  <label className={`block min-w-0 ${className}`}>
    <span className="crm-label">
      {label}
      {required && <span className="text-rose-500"> *</span>}
    </span>
    <div className="mt-1">{children}</div>
    {error ? <span data-field-error className="mt-1 block text-[11px] text-rose-600">{error}</span> : hint ? <span className="mt-1 block text-[11px] text-slate-400">{hint}</span> : null}
  </label>
);

/** In a Modal this shows above the footer, so it is visible wherever the form is scrolled. */
export const FormError: React.FC<{ message: string | null }> = ({ message }) => <FormAlert message={message} />;

/**
 * People who may interview or be a hiring manager: department team leads, HR
 * and admins (the server enforces the same rule). `keep` stays listed even if
 * not eligible, so an existing assignment still shows.
 */
export function hiringPanel(people: Person[], keep: readonly string[] = []): Person[] {
  return people.filter((p) => p.hiring_panel !== false || keep.includes(p.id));
}

export const PersonSelect: React.FC<{
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  id?: string;
  'aria-label'?: string;
  /** Only team leads, HR and admins (interviewers / hiring managers). */
  hiringPanelOnly?: boolean;
}> = ({ value, onChange, placeholder = 'Select a person', hiringPanelOnly = false, ...rest }) => {
  const { people: all } = useRecruitment();
  const people = hiringPanelOnly ? hiringPanel(all, value ? [value] : []) : all;
  return (
    <select className="crm-select w-full" value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
      <option value="">{placeholder}</option>
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.full_name}
          {p.job_title ? ` — ${p.job_title}` : ''}
        </option>
      ))}
    </select>
  );
};

export const PeoplePicker: React.FC<{ value: string[]; onChange: (ids: string[]) => void; label?: string; hiringPanelOnly?: boolean }> = ({
  value,
  onChange,
  label = 'Add a person',
  hiringPanelOnly = false,
}) => {
  const { people: all, personName } = useRecruitment();
  const people = hiringPanelOnly ? hiringPanel(all) : all;
  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((id) => (
            <span key={id} className="crm-badge crm-badge-blue gap-1">
              {personName(id)}
              <button type="button" aria-label={`Remove ${personName(id)}`} onClick={() => onChange(value.filter((v) => v !== id))}>
                <X size={11} weight="bold" />
              </button>
            </span>
          ))}
        </div>
      )}
      <select
        className="crm-select w-full"
        value=""
        aria-label={label}
        onChange={(e) => e.target.value && onChange([...value, e.target.value])}
      >
        <option value="">{label}</option>
        {people
          .filter((p) => !value.includes(p.id))
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.full_name}
              {p.job_title ? ` — ${p.job_title}` : ''}
            </option>
          ))}
      </select>
    </div>
  );
};

// ---- modal -----------------------------------------------------------------------

export const Modal: React.FC<{
  open: boolean;
  title: string;
  onClose: () => void;
  busy?: boolean;
  size?: 'md' | 'lg' | 'xl';
  footer?: React.ReactNode;
  children: React.ReactNode;
}> = ({ open, title, onClose, busy = false, size = 'md', footer, children }) => {
  const [alertSlot, setAlertSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);
  if (!open) return null;
  const width = size === 'xl' ? 'max-w-4xl' : size === 'lg' ? 'max-w-2xl' : 'max-w-lg';
  return (
    <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`crm-modal ${width} max-h-[92vh] flex flex-col`}>
        <div className="crm-modal-header">
          <h3 className="text-sm font-semibold text-slate-900 truncate">{title}</h3>
          <button type="button" className="crm-icon-btn" onClick={onClose} disabled={busy} aria-label="Close">
            <X size={16} weight="bold" />
          </button>
        </div>
        <FormAlertSlotContext.Provider value={alertSlot}>
          <div className="crm-modal-body overflow-y-auto">{children}</div>
        </FormAlertSlotContext.Provider>
        <div ref={setAlertSlot} className="shrink-0 border-t border-slate-100 px-5 py-2.5 empty:hidden" />
        {footer && <div className="crm-modal-footer">{footer}</div>}
      </div>
    </div>
  );
};

/** Small helper for modal forms: tracks busy / error / field errors around a submit. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const submit = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      return await fn();
    } catch (err) {
      const fe = fieldErrorsOf(err);
      setFields(fe);
      setError(Object.keys(fe).length ? 'Check the highlighted fields.' : errorText(err));
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  const reset = useCallback(() => {
    setError(null);
    setFields({});
  }, []);
  return { busy, error, fields, submit, reset };
}
