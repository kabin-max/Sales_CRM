/**
 * Public careers pages (no sign-in): open positions and the application form.
 * Submissions go to the same `hrms` backend and database the HR portal reads,
 * so a new application appears in Recruitment immediately.
 */
import React, { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Briefcase, CheckCircle, MapPin, UploadSimple } from '@phosphor-icons/react';
import { fileToUpload, hrApi, HrClientError, type ApplyResult, type PublicJob } from '@/lib/hrms/api';
import { useHrLoad } from '../hr/recruitment/ui';

const ARRANGEMENT: Record<string, string> = { onsite: 'On-site', hybrid: 'Hybrid', remote: 'Remote' };
const CV_ACCEPT = '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const CV_MAX = 5 * 1024 * 1024;

const Shell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="min-h-screen bg-slate-50">
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4">
        <Link to="/apply" className="font-display text-base font-bold text-slate-900">
          Digo Solution <span className="font-normal text-slate-500">Careers</span>
        </Link>
        <a href="https://digosolution.com" className="text-xs text-slate-500 hover:text-slate-800">
          digosolution.com
        </a>
      </div>
    </header>
    <main className="mx-auto max-w-4xl px-4 py-8">{children}</main>
  </div>
);

const jobMeta = (j: PublicJob) =>
  [j.department, j.location, j.work_arrangement ? ARRANGEMENT[j.work_arrangement] : null, j.type].filter(Boolean).join(' · ');

export const CareersListPage: React.FC = () => {
  const { data, error, loading, reload } = useHrLoad(() => hrApi.publicJobs(), []);
  return (
    <Shell>
      <h1 className="font-display text-2xl font-bold text-slate-900">Open positions</h1>
      <p className="mt-1 text-sm text-slate-500">Join the team building cloud and software solutions in Nepal.</p>
      <div className="mt-6 space-y-3">
        {error ? (
          <div className="crm-card p-6 text-center text-sm text-rose-600">
            {error}{' '}
            <button className="underline" onClick={reload}>
              Retry
            </button>
          </div>
        ) : loading && !data ? (
          <div className="h-24 crm-skeleton" />
        ) : (data ?? []).length === 0 ? (
          <div className="crm-card p-8 text-center text-sm text-slate-500">There are no open positions right now. Please check back soon.</div>
        ) : (
          data!.map((j) => (
            <Link key={j.id} to={`/apply/${j.id}`} className="crm-card block p-5 transition-colors hover:border-blue-300">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">{j.title}</h2>
                  <p className="mt-0.5 text-xs text-slate-500">{jobMeta(j)}</p>
                </div>
                {j.deadline && <span className="shrink-0 text-[11px] text-slate-500">Apply by {new Date(`${j.deadline}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>}
              </div>
            </Link>
          ))
        )}
      </div>
    </Shell>
  );
};

interface Form {
  full_name: string;
  email: string;
  phone: string;
  address: string;
  education: string;
  experience: string;
  skills: string;
  linkedin_url: string;
  portfolio_url: string;
  cover_letter: string;
  consent: boolean;
  website: string; // honeypot
  answers: Record<string, string>;
}

const EMPTY: Form = {
  full_name: '',
  email: '',
  phone: '',
  address: '',
  education: '',
  experience: '',
  skills: '',
  linkedin_url: '',
  portfolio_url: '',
  cover_letter: '',
  consent: false,
  website: '',
  answers: {},
};

const Label: React.FC<{ text: string; required?: boolean; error?: string; children: React.ReactNode; className?: string }> = ({ text, required, error, children, className = '' }) => (
  <label className={`block ${className}`}>
    <span className="text-xs font-medium text-slate-700">
      {text}
      {required && <span className="text-rose-500"> *</span>}
    </span>
    <div className="mt-1">{children}</div>
    {error && <span className="mt-1 block text-[11px] text-rose-600">{error}</span>}
  </label>
);

export const CareersApplyPage: React.FC = () => {
  const { jobId = '' } = useParams();
  const jobs = useHrLoad(() => hrApi.publicJobs(), []);
  const job = useMemo(() => jobs.data?.find((j) => j.id === jobId) ?? null, [jobs.data, jobId]);
  const [form, setForm] = useState<Form>(EMPTY);
  const [cv, setCv] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<ApplyResult | null>(null);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  if (jobs.loading && !jobs.data)
    return (
      <Shell>
        <div className="h-64 crm-skeleton" />
      </Shell>
    );
  if (!job)
    return (
      <Shell>
        <div className="crm-card p-8 text-center">
          <p className="text-sm text-slate-700">This position is no longer accepting applications.</p>
          <Link to="/apply" className="mt-3 inline-block text-sm text-blue-700 hover:underline">
            See open positions
          </Link>
        </div>
      </Shell>
    );

  if (done)
    return (
      <Shell>
        <div className="crm-card p-8 text-center">
          <CheckCircle size={44} weight="duotone" className="mx-auto text-emerald-500" />
          <h1 className="mt-3 text-lg font-semibold text-slate-900">Application submitted</h1>
          <p className="mt-1 text-sm text-slate-600">
            Thank you for applying for <b>{done.job_title}</b>. Your reference number is <b>{done.application_code}</b>. We have sent a confirmation to your email and will
            contact you about the next steps.
          </p>
        </div>
      </Shell>
    );

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const local: Record<string, string> = {};
    if (!cv) local.cv = 'Attach your CV.';
    else if (cv.size > CV_MAX) local.cv = 'The CV must be 5 MB or smaller.';
    if (!form.consent) local.consent = 'Please agree so we can process your application.';
    if (Object.keys(local).length) {
      setErrors(local);
      setError('Please check the highlighted fields.');
      return;
    }
    setBusy(true);
    try {
      const upload = await fileToUpload(cv!);
      const res = await hrApi.apply({
        career_id: job.id,
        full_name: form.full_name,
        email: form.email,
        phone: form.phone,
        address: form.address,
        education: form.education,
        experience: form.experience,
        skills: form.skills,
        linkedin_url: form.linkedin_url || undefined,
        portfolio_url: form.portfolio_url || undefined,
        cover_letter: form.cover_letter,
        consent: form.consent,
        website: form.website,
        answers: form.answers,
        cv: upload,
      });
      setDone(res);
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (err instanceof HrClientError) {
        setErrors(err.fieldErrors);
        setError(err.code === 'DUPLICATE_APPLICATION' ? 'You have already applied for this position with this email address.' : err.message);
      } else setError('Your application could not be sent. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <Link to="/apply" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
        <ArrowLeft size={12} /> All positions
      </Link>
      <div className="mt-3 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <article className="lg:col-span-2">
          <h1 className="font-display text-xl font-bold text-slate-900">{job.title}</h1>
          <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
            <MapPin size={12} /> {jobMeta(job)}
          </p>
          {job.salary_range && <p className="mt-1 text-xs text-slate-600">Salary: {job.salary_range}</p>}
          {(job.experience_min_years !== null || job.experience_max_years !== null) && (
            <p className="mt-1 text-xs text-slate-600">
              Experience: {job.experience_min_years ?? 0}
              {job.experience_max_years !== null ? `–${job.experience_max_years}` : '+'} years
            </p>
          )}
          <div className="mt-4 space-y-4 text-sm text-slate-700">
            <section>
              <p className="whitespace-pre-wrap">{job.description}</p>
            </section>
            {job.responsibilities && (
              <section>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Responsibilities</h2>
                <p className="mt-1 whitespace-pre-wrap">{job.responsibilities}</p>
              </section>
            )}
            {job.qualifications && (
              <section>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Qualifications</h2>
                <p className="mt-1 whitespace-pre-wrap">{job.qualifications}</p>
              </section>
            )}
            {job.skills.length > 0 && (
              <section>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Skills</h2>
                <p className="mt-1">{job.skills.join(', ')}</p>
              </section>
            )}
            {job.benefits && (
              <section>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Benefits</h2>
                <p className="mt-1 whitespace-pre-wrap">{job.benefits}</p>
              </section>
            )}
          </div>
        </article>

        <form className="crm-card space-y-4 p-5 lg:col-span-3" onSubmit={onSubmit} noValidate>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Briefcase size={16} /> Apply for this position
          </h2>
          {error && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}
          {/* Honeypot: hidden from people, filled by bots. */}
          <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" value={form.website} onChange={(e) => set('website', e.target.value)} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Label text="Full name" required error={errors.full_name}>
              <input className="crm-input w-full" autoComplete="name" value={form.full_name} onChange={(e) => set('full_name', e.target.value)} />
            </Label>
            <Label text="Email" required error={errors.email}>
              <input type="email" className="crm-input w-full" autoComplete="email" value={form.email} onChange={(e) => set('email', e.target.value)} />
            </Label>
            <Label text="Phone" required error={errors.phone}>
              <input type="tel" className="crm-input w-full" autoComplete="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} />
            </Label>
            <Label text="Address" required error={errors.address}>
              <input className="crm-input w-full" autoComplete="street-address" value={form.address} onChange={(e) => set('address', e.target.value)} />
            </Label>
          </div>
          <Label text="Education" required error={errors.education}>
            <textarea className="crm-textarea w-full" rows={2} placeholder="Highest degree, institution, year" value={form.education} onChange={(e) => set('education', e.target.value)} />
          </Label>
          <Label text="Work experience" required error={errors.experience}>
            <textarea className="crm-textarea w-full" rows={3} placeholder="Recent roles, companies, years" value={form.experience} onChange={(e) => set('experience', e.target.value)} />
          </Label>
          <Label text="Skills" required error={errors.skills}>
            <input className="crm-input w-full" placeholder="e.g. React, Node.js, AWS" value={form.skills} onChange={(e) => set('skills', e.target.value)} />
          </Label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Label text="LinkedIn profile" error={errors.linkedin_url}>
              <input type="url" className="crm-input w-full" placeholder="https://" value={form.linkedin_url} onChange={(e) => set('linkedin_url', e.target.value)} />
            </Label>
            <Label text="Portfolio" error={errors.portfolio_url}>
              <input type="url" className="crm-input w-full" placeholder="https://" value={form.portfolio_url} onChange={(e) => set('portfolio_url', e.target.value)} />
            </Label>
          </div>
          <Label text="Cover letter" required error={errors.cover_letter}>
            <textarea className="crm-textarea w-full" rows={5} value={form.cover_letter} onChange={(e) => set('cover_letter', e.target.value)} />
          </Label>
          {job.questions.map((q) => (
            <Label key={q.id} text={q.label} required={q.required} error={errors[`answers.${q.id}`]}>
              {q.type === 'long_text' ? (
                <textarea className="crm-textarea w-full" rows={3} value={form.answers[q.id] ?? ''} onChange={(e) => set('answers', { ...form.answers, [q.id]: e.target.value })} />
              ) : q.type === 'yes_no' ? (
                <select className="crm-select w-full" value={form.answers[q.id] ?? ''} onChange={(e) => set('answers', { ...form.answers, [q.id]: e.target.value })}>
                  <option value="">Choose…</option>
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              ) : (
                <input
                  type={q.type === 'number' ? 'number' : 'text'}
                  className="crm-input w-full"
                  value={form.answers[q.id] ?? ''}
                  onChange={(e) => set('answers', { ...form.answers, [q.id]: e.target.value })}
                />
              )}
            </Label>
          ))}
          <Label text="CV / résumé (PDF or Word, up to 5 MB)" required error={errors.cv}>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-3 text-xs text-slate-600 hover:border-blue-400">
              <UploadSimple size={16} />
              <span className="truncate">{cv ? `${cv.name} (${Math.ceil(cv.size / 1024)} KB)` : 'Choose a file'}</span>
              <input type="file" accept={CV_ACCEPT} className="sr-only" onChange={(e) => setCv(e.target.files?.[0] ?? null)} />
            </label>
          </Label>
          <label className="flex items-start gap-2 text-xs text-slate-600">
            <input type="checkbox" className="mt-0.5" checked={form.consent} onChange={(e) => set('consent', e.target.checked)} />
            <span>
              I agree that Digo Solution may store and process my personal information and CV for the purpose of evaluating my application.
            </span>
          </label>
          {errors.consent && <span className="block text-[11px] text-rose-600">{errors.consent}</span>}
          <button type="submit" className="crm-btn-primary w-full" disabled={busy}>
            {busy ? 'Submitting…' : 'Submit application'}
          </button>
        </form>
      </div>
    </Shell>
  );
};
