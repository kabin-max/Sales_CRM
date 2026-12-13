/**
 * Candidate offer page (no sign-in). The 64-hex token in the emailed link is
 * the only credential; the server stores just its hash.
 */
import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle, FilePdf, XCircle } from '@phosphor-icons/react';
import { base64ToBlobUrl, EMPLOYMENT_TYPE_LABELS, hrApi, HrClientError, type CandidateOfferView } from '@/lib/hrms/api';

const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-IN')}`;
const date = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

export const OfferResponsePage: React.FC = () => {
  const { token = '' } = useParams();
  const [offer, setOffer] = useState<(CandidateOfferView & { pdf: string }) | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choice, setChoice] = useState<'accepted' | 'declined' | null>(null);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  useEffect(() => {
    hrApi
      .publicOffer(token)
      .then(setOffer)
      .catch((err) => setLoadError(err instanceof HrClientError && err.status === 404 ? 'This offer link is not valid. Please use the link from your offer email.' : 'The offer could not be loaded. Please try again later.'));
  }, [token]);

  const respond = async () => {
    if (!choice) return;
    setBusy(true);
    setError(null);
    try {
      const r = await hrApi.respondOffer(token, { response: choice, full_name: name, note: note || undefined });
      setResult(r.status);
    } catch (err) {
      if (err instanceof HrClientError && err.status === 410) setResult('expired');
      else setError(err instanceof HrClientError ? err.fieldErrors.full_name ?? err.message : 'Your response could not be sent. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const status = result ?? (offer?.expired ? 'expired' : offer?.status);
  const d = offer?.details;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-2xl px-4 py-4 font-display text-base font-bold text-slate-900">{d?.company_name ?? 'Digo Solution'}</div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-8">
        {loadError ? (
          <div className="crm-card p-8 text-center text-sm text-slate-700">{loadError}</div>
        ) : !offer || !d ? (
          <div className="h-64 crm-skeleton" />
        ) : (
          <div className="crm-card p-6">
            <h1 className="font-display text-xl font-bold text-slate-900">Offer of employment</h1>
            <p className="mt-1 text-sm text-slate-600">
              Dear {d.candidate_name}, we are pleased to offer you the position of <b>{d.position}</b> in {d.department}.
            </p>
            <dl className="mt-5 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              <Item label="Designation">{d.designation}</Item>
              <Item label="Employment type">{EMPLOYMENT_TYPE_LABELS[d.employment_type] ?? d.employment_type}</Item>
              <Item label="Reporting to">{d.reporting_manager}</Item>
              <Item label="Joining date">{date(d.joining_date)}</Item>
              <Item label="Basic salary (monthly)">{money(d.basic_salary, d.currency)}</Item>
              {d.allowances.length > 0 && <Item label="Allowances">{d.allowances.map((a) => `${a.name}: ${money(a.amount, d.currency)}`).join(', ')}</Item>}
              <Item label="Working schedule">{d.working_schedule}</Item>
              <Item label="Probation">{d.probation_months} months</Item>
            </dl>
            {d.benefits && <Block label="Benefits">{d.benefits}</Block>}
            <Block label="Terms and conditions">{d.terms}</Block>
            {offer.pdf && (
              <button type="button" className="crm-btn-secondary mt-4" onClick={() => window.open(base64ToBlobUrl(offer.pdf), '_blank', 'noopener,noreferrer')}>
                <FilePdf size={14} /> Download offer letter ({offer.offer_code}.pdf)
              </button>
            )}

            <div className="mt-6 border-t border-slate-200 pt-5">
              {status === 'accepted' ? (
                <Outcome ok title="You accepted this offer" text="Thank you! Our HR team will contact you about onboarding." />
              ) : status === 'declined' ? (
                <Outcome title="You declined this offer" text="Thank you for letting us know. We wish you all the best." />
              ) : status === 'expired' ? (
                <Outcome title="This offer has expired" text={`It was valid until ${date(d.expiry_date)}. Please contact our HR team if you are still interested.`} />
              ) : status === 'withdrawn' ? (
                <Outcome title="This offer is no longer available" text="Please contact our HR team for details." />
              ) : (
                <>
                  <p className="text-sm text-slate-700">
                    Please respond by <b>{date(d.expiry_date)}</b>.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <button type="button" className={choice === 'accepted' ? 'crm-btn-primary' : 'crm-btn-secondary'} onClick={() => setChoice('accepted')}>
                      Accept offer
                    </button>
                    <button type="button" className={choice === 'declined' ? 'crm-btn-danger' : 'crm-btn-secondary'} onClick={() => setChoice('declined')}>
                      Decline
                    </button>
                  </div>
                  {choice && (
                    <div className="mt-4 space-y-3">
                      <label className="block">
                        <span className="text-xs font-medium text-slate-700">Type your full name to confirm ({d.candidate_name})</span>
                        <input className="crm-input mt-1 w-full" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                      </label>
                      <label className="block">
                        <span className="text-xs font-medium text-slate-700">Message to HR (optional)</span>
                        <textarea className="crm-textarea mt-1 w-full" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
                      </label>
                      {error && (
                        <p role="alert" className="text-xs text-rose-600">
                          {error}
                        </p>
                      )}
                      <button type="button" className={choice === 'accepted' ? 'crm-btn-primary' : 'crm-btn-danger'} disabled={busy || !name.trim()} onClick={respond}>
                        {busy ? 'Sending…' : choice === 'accepted' ? 'Confirm acceptance' : 'Confirm decline'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

const Item: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{label}</dt>
    <dd className="text-slate-800">{children}</dd>
  </div>
);

const Block: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="mt-4">
    <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{label}</div>
    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{children}</p>
  </div>
);

const Outcome: React.FC<{ ok?: boolean; title: string; text: string }> = ({ ok, title, text }) => (
  <div className="flex items-start gap-3">
    {ok ? <CheckCircle size={28} weight="duotone" className="text-emerald-500" /> : <XCircle size={28} weight="duotone" className="text-slate-400" />}
    <div>
      <div className="text-sm font-semibold text-slate-900">{title}</div>
      <p className="text-sm text-slate-600">{text}</p>
    </div>
  </div>
);
