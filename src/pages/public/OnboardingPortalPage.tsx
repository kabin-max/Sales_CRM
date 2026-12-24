/**
 * New hire onboarding (no sign-in): the 64-hex token from the email is the
 * only credential. Identity and bank numbers are never sent back to the
 * browser — fields show "on file" and can be re-entered to change them.
 */
import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle, LockKey, UploadSimple, WarningCircle } from '@phosphor-icons/react';
import { fileToUpload, hrApi, HrClientError, type OnboardingPersonal, type PublicOnboarding, type SensitiveField } from '@/lib/hrms/api';

const DOC_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
const MAX = 5 * 1024 * 1024;

const PERSONAL_FIELDS: Array<{ key: keyof OnboardingPersonal; label: string; type?: string; required?: boolean; options?: Array<[string, string]> }> = [
  { key: 'date_of_birth', label: 'Date of birth', type: 'date', required: true },
  { key: 'gender', label: 'Gender', required: true, options: [['female', 'Female'], ['male', 'Male'], ['other', 'Other'], ['prefer_not_to_say', 'Prefer not to say']] },
  { key: 'marital_status', label: 'Marital status', options: [['single', 'Single'], ['married', 'Married'], ['other', 'Other'], ['prefer_not_to_say', 'Prefer not to say']] },
  { key: 'personal_phone', label: 'Mobile number', type: 'tel', required: true },
  { key: 'permanent_address', label: 'Permanent address', required: true },
  { key: 'current_address', label: 'Current address' },
  { key: 'emergency_contact_name', label: 'Emergency contact name', required: true },
  { key: 'emergency_contact_relation', label: 'Relationship', required: true },
  { key: 'emergency_contact_phone', label: 'Emergency contact phone', type: 'tel', required: true },
];

const SENSITIVE: Array<{ key: SensitiveField; label: string; type?: string; required?: boolean; placeholder?: string }> = [
  { key: 'citizenship_no', label: 'Citizenship number', required: true, placeholder: 'As printed' },
  { key: 'citizenship_issue_district', label: 'Issue district', required: true },
  { key: 'citizenship_issue_date', label: 'Issue date', type: 'date' },
  { key: 'pan_no', label: 'PAN (9 digits)', placeholder: 'If you have one' },
  { key: 'bank_name', label: 'Bank name', required: true },
  { key: 'bank_branch', label: 'Branch' },
  { key: 'bank_account_name', label: 'Account holder name', required: true },
  { key: 'bank_account_no', label: 'Account number', required: true },
];

export const OnboardingPortalPage: React.FC = () => {
  const { token = '' } = useParams();
  const [data, setData] = useState<PublicOnboarding | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [personal, setPersonal] = useState<Partial<OnboardingPersonal>>({});
  const [sensitive, setSensitive] = useState<Partial<Record<SensitiveField, string>>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    hrApi
      .publicOnboarding(token)
      .then((d) => {
        setData(d);
        setPersonal(d.personal ?? {});
      })
      .catch((err) =>
        setLoadError(
          err instanceof HrClientError && err.status === 404
            ? 'This onboarding link is not valid. Please use the latest link from your email, or contact our HR team for a new one.'
            : err instanceof HrClientError
              ? err.message
              : 'The page could not be loaded. Please try again later.',
        ),
      );
  }, [token]);

  const act = async (key: string, fn: () => Promise<PublicOnboarding>, success: string) => {
    setBusy(key);
    setMessage(null);
    setErrors({});
    try {
      const d = await fn();
      setData(d);
      setMessage({ tone: 'ok', text: success });
      return true;
    } catch (err) {
      if (err instanceof HrClientError) {
        setErrors(err.fieldErrors);
        setMessage({ tone: 'error', text: err.message });
      } else setMessage({ tone: 'error', text: 'That did not work. Check your connection and try again.' });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    act(
      'save',
      () => {
        const body: Record<string, unknown> = { ...personal };
        for (const [k, v] of Object.entries(sensitive)) if (v) body[k] = v;
        return hrApi.savePublicOnboarding(token, body);
      },
      'Saved.',
    ).then((ok) => ok && setSensitive({}));

  const upload = (docType: string, file: File) => {
    if (file.size > MAX) {
      setMessage({ tone: 'error', text: 'Files must be 5 MB or smaller.' });
      return;
    }
    void act('doc-' + docType, async () => hrApi.uploadOnboardingDocument(token, docType, await fileToUpload(file)), 'Uploaded.');
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-3xl px-4 py-4 font-display text-base font-bold text-slate-900">
          {data?.company_name ?? 'Digo Solution'} <span className="font-normal text-slate-500">Onboarding</span>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-8">
        {loadError ? (
          <div className="crm-card p-8 text-center text-sm text-slate-700">{loadError}</div>
        ) : !data ? (
          <div className="h-64 crm-skeleton" />
        ) : (
          <>
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900">Welcome, {data.full_name}!</h1>
              <p className="mt-1 text-sm text-slate-600">
                {data.job_title}
                {data.joining_date ? ` · joining ${new Date(`${data.joining_date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}
              </p>
            </div>

            {!data.editable ? (
              <div className="crm-card flex items-start gap-3 p-5">
                <CheckCircle size={28} weight="duotone" className="text-emerald-500" />
                <div className="text-sm text-slate-700">
                  {data.status === 'submitted'
                    ? 'Thank you — your information has been submitted. Our HR team is reviewing it and will contact you if anything else is needed.'
                    : data.status === 'cancelled'
                      ? 'This onboarding is no longer active. Please contact our HR team.'
                      : 'Your onboarding information has been reviewed. Welcome aboard!'}
                </div>
              </div>
            ) : (
              <>
                {data.changes_note && (
                  <div className="crm-card flex gap-3 border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                    <WarningCircle size={20} className="shrink-0" /> <span>HR asked for changes: {data.changes_note}</span>
                  </div>
                )}
                {message && (
                  <div role="status" className={`rounded-lg border px-3 py-2 text-xs ${message.tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`}>
                    {message.text}
                  </div>
                )}

                <section className="crm-card space-y-3 p-5">
                  <h2 className="text-sm font-semibold text-slate-900">Personal details</h2>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {PERSONAL_FIELDS.map((f) => (
                      <label key={f.key} className="block">
                        <span className="text-xs font-medium text-slate-700">
                          {f.label}
                          {f.required && <span className="text-rose-500"> *</span>}
                        </span>
                        {f.options ? (
                          <select className="crm-select mt-1 w-full" value={personal[f.key] ?? ''} onChange={(e) => setPersonal({ ...personal, [f.key]: e.target.value || null })}>
                            <option value="">Choose…</option>
                            {f.options.map(([v, l]) => (
                              <option key={v} value={v}>
                                {l}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input type={f.type ?? 'text'} className="crm-input mt-1 w-full" value={personal[f.key] ?? ''} onChange={(e) => setPersonal({ ...personal, [f.key]: e.target.value || null })} />
                        )}
                        {errors[f.key] && <span className="mt-1 block text-[11px] text-rose-600">{errors[f.key]}</span>}
                      </label>
                    ))}
                  </div>
                </section>

                <section className="crm-card space-y-3 p-5">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <LockKey size={16} /> Identity and bank details
                  </h2>
                  <p className="text-xs text-slate-500">Stored securely. HR administrators can see them, and Finance can see your bank details and PAN to pay your salary. Values already on file are not shown again; type a new value only to change one.</p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {SENSITIVE.map((f) => (
                      <label key={f.key} className="block">
                        <span className="text-xs font-medium text-slate-700">
                          {f.label}
                          {f.required && <span className="text-rose-500"> *</span>}
                          {data.sensitive_on_file[f.key] && <span className="ml-1 text-[10px] font-normal text-emerald-700">✓ on file</span>}
                        </span>
                        <input
                          type={f.type ?? 'text'}
                          autoComplete="off"
                          className="crm-input mt-1 w-full"
                          placeholder={data.sensitive_on_file[f.key] ? 'On file — type to replace' : f.placeholder}
                          value={sensitive[f.key] ?? ''}
                          onChange={(e) => setSensitive({ ...sensitive, [f.key]: e.target.value })}
                        />
                        {errors[f.key] && <span className="mt-1 block text-[11px] text-rose-600">{errors[f.key]}</span>}
                      </label>
                    ))}
                  </div>
                  <div className="flex justify-end">
                    <button className="crm-btn-primary" disabled={busy !== null} onClick={save}>
                      {busy === 'save' ? 'Saving…' : 'Save details'}
                    </button>
                  </div>
                </section>

                <section className="crm-card space-y-3 p-5">
                  <h2 className="text-sm font-semibold text-slate-900">Documents</h2>
                  <p className="text-xs text-slate-500">PDF, JPG or PNG, up to 5 MB each.</p>
                  <ul className="divide-y divide-slate-100">
                    {data.requirements.map((r) => (
                      <li key={r.doc_type} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <div className="text-sm text-slate-800">
                            {r.label}
                            {r.required && <span className="text-rose-500"> *</span>}
                          </div>
                          {r.description && <div className="text-[11px] text-slate-500">{r.description}</div>}
                          {r.uploaded && (
                            <div className={`text-[11px] ${r.uploaded.status === 'rejected' ? 'text-rose-600' : 'text-slate-500'}`}>
                              {r.uploaded.file_name} — {r.uploaded.status === 'rejected' ? `needs re-upload: ${r.uploaded.review_note}` : r.uploaded.status === 'verified' ? 'verified' : 'uploaded'}
                            </div>
                          )}
                        </div>
                        <label className={`crm-btn-secondary cursor-pointer ${busy ? 'pointer-events-none opacity-50' : ''}`}>
                          <UploadSimple size={14} /> {busy === 'doc-' + r.doc_type ? 'Uploading…' : r.uploaded ? 'Replace' : 'Upload'}
                          <input
                            type="file"
                            accept={DOC_ACCEPT}
                            className="sr-only"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              if (f) upload(r.doc_type, f);
                            }}
                          />
                        </label>
                      </li>
                    ))}
                  </ul>
                </section>

                <section className="crm-card p-5">
                  {data.missing.length > 0 ? (
                    <p className="text-xs text-slate-600">
                      Still needed (as last saved): <b>{data.missing.join(', ')}</b>.
                    </p>
                  ) : (
                    <p className="text-xs text-emerald-700">Everything required is in. Submit when you are ready — you cannot change it afterwards unless HR asks.</p>
                  )}
                  <button
                    className="crm-btn-primary mt-3 w-full"
                    disabled={busy !== null}
                    onClick={() =>
                      act(
                        'submit',
                        async () => {
                          // Save what is on screen first, then submit (the server re-checks completeness).
                          const body: Record<string, unknown> = { ...personal };
                          for (const [k, v] of Object.entries(sensitive)) if (v) body[k] = v;
                          await hrApi.savePublicOnboarding(token, body);
                          setSensitive({});
                          return hrApi.submitOnboarding(token);
                        },
                        'Submitted. Thank you!',
                      )
                    }
                  >
                    {busy === 'submit' ? 'Submitting…' : 'Submit to HR'}
                  </button>
                </section>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
};
