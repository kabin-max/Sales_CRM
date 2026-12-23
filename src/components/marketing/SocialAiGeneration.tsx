/**
 * AI content generation UI (Social Media Content page).
 *
 *  - AiGenerateModal: poster + brand + Facebook/LinkedIn/Both + instruction →
 *    creates the content item and starts generation on the server.
 *  - AiGenerationPanel: progress, generated draft, QC and AI-review results
 *    for one content item, plus Regenerate.
 *
 * Rules shown here are enforced on the server (socialAi.ts, dmDomain.ts and
 * the 032 guard trigger); the UI only explains them. AI approval is never
 * human approval.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowsClockwise,
  CheckCircle,
  CircleNotch,
  ShieldCheck,
  ShieldWarning,
  Lightning,
  UploadSimple,
  WarningCircle,
  X,
  XCircle,
} from '@phosphor-icons/react';
import {
  CONTENT_AI_STATUS_LABELS,
  SUPPORTED_SOCIAL_BRANDS,
  type AiIntegrationStatus,
  type ContentAiStatus,
  type DmActor,
  type DmSnapshot,
  type SocialAiGeneration,
  type SocialContent,
  type SupportedSocialBrand,
} from '@/types/marketing';
import { isDmLead } from '@/lib/marketing/dmDomain';
import { dmService } from '@/lib/marketing/dmService';
import { AI_NOT_CONFIGURED_STATUS, socialAiClient } from '@/lib/marketing/socialAiClient';
import { useToast } from '@/context/ToastContext';
import { DmModal, formatDateTime, friendlyError, timeAgo, type UseDmWorkspace } from './dmUi';

const INSTRUCTION_MAX = 2000;
const GENERATABLE_STATUSES = ['idea', 'planned', 'content_creation', 'changes_requested'];
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

// ---------------------------------------------------------------------------
// Integration status
// ---------------------------------------------------------------------------

let cachedAiStatus: AiIntegrationStatus | null = null;

export function useAiIntegration(): { status: AiIntegrationStatus; loading: boolean } {
  const [status, setStatus] = useState<AiIntegrationStatus>(cachedAiStatus ?? AI_NOT_CONFIGURED_STATUS);
  const [loading, setLoading] = useState(!cachedAiStatus);
  useEffect(() => {
    let alive = true;
    socialAiClient
      .status()
      .then((s) => {
        cachedAiStatus = s;
        if (alive) setStatus(s);
      })
      .catch((err) => alive && setStatus({ ...AI_NOT_CONFIGURED_STATUS, error: friendlyError(err) }))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);
  return { status, loading };
}

const NotConfigured: React.FC<{ status: AiIntegrationStatus }> = ({ status }) => (
  <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="status">
    <WarningCircle size={15} weight="bold" className="mt-0.5 shrink-0" />
    {status.error ? (
      <p>
        <strong>AI generation is unavailable.</strong> {status.error}
      </p>
    ) : (
    <p>
      <strong>AI generation is not configured.</strong> An administrator must connect the n8n AI workflow on the server
      {status.missing.length ? ` (missing: ${status.missing.join(', ')})` : ''}. Nothing is sent until then.
    </p>
    )}
  </div>
);

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

const AI_BADGE_CLASS: Record<ContentAiStatus, string> = {
  requested: 'crm-badge-blue',
  ai_approved: 'crm-badge-emerald',
  qc_failed: 'crm-badge-rose',
  ai_rejected: 'crm-badge-rose',
  generation_failed: 'crm-badge-rose',
  stale: 'crm-badge-amber',
};

export const AiStatusBadge: React.FC<{ status: ContentAiStatus | null | undefined }> = ({ status }) =>
  status ? (
    <span className={`crm-badge ${AI_BADGE_CLASS[status]}`} title="AI generation status (not human approval)">
      {status === 'requested' ? <CircleNotch size={11} className="animate-spin" /> : <Lightning size={11} weight="fill" />}
      {CONTENT_AI_STATUS_LABELS[status]}
    </span>
  ) : null;

// ---------------------------------------------------------------------------
// Generate with AI (new content)
// ---------------------------------------------------------------------------

type PlatformChoice = 'facebook' | 'linkedin' | 'both';
const PLATFORM_CHOICES: Array<{ value: PlatformChoice; label: string }> = [
  { value: 'facebook', label: 'Facebook' },
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'both', label: 'Both' },
];

export const AiGenerateModal: React.FC<{
  open: boolean;
  data: DmSnapshot;
  ws: UseDmWorkspace;
  integration: AiIntegrationStatus;
  onClose: () => void;
  onStarted: (contentId: string) => void;
}> = ({ open, data, ws, integration, onClose, onStarted }) => {
  const { showToast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [brand, setBrand] = useState<SupportedSocialBrand | ''>('');
  const [platform, setPlatform] = useState<PlatformChoice>('facebook');
  const [instruction, setInstruction] = useState('');
  const [projectId, setProjectId] = useState('');
  const [asset, setAsset] = useState<{ url: string; name: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setBrand('');
    setPlatform('facebook');
    setInstruction('');
    setProjectId('');
    setAsset(null);
    setError(null);
  }, [open]);

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      showToast('Upload a PNG, JPEG, WebP or GIF poster.', 'error');
      return;
    }
    try {
      setUploading(true);
      const a = await dmService.uploadAsset(file);
      setAsset({ url: a.url, name: a.name });
    } catch (err) {
      showToast(friendlyError(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!asset) return setError('Upload a poster first.');
    if (!/^https:\/\//i.test(asset.url)) return setError('The poster must be stored in the CRM media storage. Re-upload it.');
    if (!brand) return setError('Select a brand.');
    if (instruction.length > INSTRUCTION_MAX) return setError(`The instruction is limited to ${INSTRUCTION_MAX} characters.`);
    setError(null);
    setBusy(true);
    const platforms = platform === 'both' ? (['facebook', 'linkedin'] as const) : ([platform] as const);
    const created = await ws.run<SocialContent>(
      {
        type: 'content.create',
        input: {
          title: title.trim() || `${brand} AI draft — ${new Date().toLocaleDateString()}`,
          brand,
          brands: [brand],
          platform: platforms[0],
          platforms: [...platforms],
          caption: '',
          asset_url: asset.url,
          asset_name: asset.name,
          project_id: projectId || null,
          status: 'planned',
        },
      },
    );
    if (!created || typeof created !== 'object') {
      setBusy(false);
      return;
    }
    try {
      await socialAiClient.generate(created.id, instruction);
      showToast('Sent for AI generation', 'success');
    } catch (err) {
      // The content exists; generation can be retried from its panel.
      showToast(`Content saved, but AI generation did not start: ${friendlyError(err)}`, 'error');
    } finally {
      setBusy(false);
    }
    onStarted(created.id);
    onClose();
  };

  return (
    <DmModal
      open={open}
      wide
      busy={busy}
      title="Generate social post with AI"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="crm-btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="dm-ai-form" className="crm-btn-primary" disabled={busy || uploading || !integration.configured}>
            <Lightning size={14} weight="fill" /> {busy ? 'Sending...' : 'Post Automation'}
          </button>
        </>
      }
    >
      <form id="dm-ai-form" onSubmit={submit} className="grid grid-cols-1 md:grid-cols-[1fr_240px] gap-4">
        <div className="space-y-3">
          {!integration.configured && <NotConfigured status={integration} />}
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
          <fieldset>
            <legend className="crm-label">Brand *</legend>
            <div className="flex flex-wrap gap-1.5" role="radiogroup">
              {SUPPORTED_SOCIAL_BRANDS.map((b) => (
                <label key={b} className={`inline-flex cursor-pointer items-center rounded-full border px-2.5 py-1 text-[11px] font-medium ${brand === b ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
                  <input type="radio" name="ai-brand" className="sr-only" checked={brand === b} onChange={() => setBrand(b)} />
                  {b}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="crm-label">Publish on *</legend>
            <div className="flex flex-wrap gap-1.5" role="radiogroup">
              {PLATFORM_CHOICES.map((p) => (
                <label key={p.value} className={`inline-flex cursor-pointer items-center rounded-full border px-2.5 py-1 text-[11px] font-medium ${platform === p.value ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
                  <input type="radio" name="ai-platform" className="sr-only" checked={platform === p.value} onChange={() => setPlatform(p.value)} />
                  {p.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <div className="flex items-center justify-between">
              <label className="crm-label" htmlFor="ai-instruction">Initial caption / content instruction</label>
              <span className={`text-[11px] font-mono ${instruction.length > INSTRUCTION_MAX ? 'font-semibold text-rose-600' : 'text-slate-500'}`}>{instruction.length}/{INSTRUCTION_MAX}</span>
            </div>
            <textarea
              id="ai-instruction"
              rows={5}
              className="crm-textarea"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="e.g. Announce the new AWS DevOps batch starting next month; focus on hands-on projects."
            />
            <p className="mt-1 text-[10px] text-slate-500">The AI uses only the approved brand facts and rules; it cannot add claims you type here that the brand rules don't allow.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="crm-label" htmlFor="ai-title">Title (optional)</label>
              <input id="ai-title" className="crm-input w-full" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Defaults to brand + date" />
            </div>
            <div>
              <label className="crm-label" htmlFor="ai-project">Campaign / project</label>
              <select id="ai-project" className="crm-select w-full" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">— None —</option>
                {data.projects.map((p) => <option key={p.id} value={p.id}>{p.key} · {p.name}</option>)}
              </select>
            </div>
          </div>
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
            The draft is checked automatically (quality check + AI review). Passing those checks is <strong>not</strong> approval:
            the Lead Marketer or assigned reviewer must still approve it before it can be published.
          </p>
        </div>
        <div className="space-y-2">
          <span className="crm-label">Poster *</span>
          {asset ? (
            <img src={asset.url} alt={asset.name || 'Poster'} className="aspect-square w-full rounded-lg border border-slate-200 bg-slate-50 object-contain" />
          ) : (
            <div className="flex aspect-square w-full items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-[11px] text-slate-400">No poster yet</div>
          )}
          <input ref={fileRef} type="file" accept={IMAGE_TYPES.join(',')} className="hidden" onChange={upload} aria-label="Upload poster" />
          <div className="flex gap-1.5">
            <button type="button" className="crm-btn-secondary h-8 flex-1" disabled={uploading || busy} onClick={() => fileRef.current?.click()}>
              <UploadSimple size={14} weight="bold" /> {uploading ? 'Uploading...' : asset ? 'Replace' : 'Upload poster'}
            </button>
            {asset && (
              <button type="button" className="crm-icon-btn h-8 w-8" aria-label="Remove poster" onClick={() => setAsset(null)} disabled={busy}>
                <X size={14} />
              </button>
            )}
          </div>
          <p className="text-[10px] text-slate-400">PNG, JPEG, WebP or GIF up to 10 MB, stored in the CRM's media storage.</p>
        </div>
      </form>
    </DmModal>
  );
};

// ---------------------------------------------------------------------------
// Result panel (content drawer)
// ---------------------------------------------------------------------------

const OUTCOME_COPY: Record<ContentAiStatus, { tone: string; icon: React.ReactNode; title: string; body: string }> = {
  requested: {
    tone: 'border-blue-200 bg-blue-50 text-blue-900',
    icon: <CircleNotch size={16} className="animate-spin" />,
    title: 'Generating…',
    body: 'The AI is writing the post, then the quality check and AI review run. The content is locked until the result arrives.',
  },
  ai_approved: {
    tone: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    icon: <ShieldCheck size={16} weight="fill" />,
    title: 'Passed QC and AI review',
    body: 'The draft was copied into the caption and hashtags. This is not human approval: submit it for review so the Lead Marketer or reviewer can approve, reject or request changes.',
  },
  qc_failed: {
    tone: 'border-rose-200 bg-rose-50 text-rose-900',
    icon: <ShieldWarning size={16} weight="fill" />,
    title: 'Quality check failed',
    body: 'This draft cannot be submitted, approved or published. Adjust the instruction or poster and generate again.',
  },
  ai_rejected: {
    tone: 'border-rose-200 bg-rose-50 text-rose-900',
    icon: <XCircle size={16} weight="fill" />,
    title: 'Rejected by AI review',
    body: 'This draft cannot be submitted, approved or published. Adjust the instruction or poster and generate again.',
  },
  generation_failed: {
    tone: 'border-rose-200 bg-rose-50 text-rose-900',
    icon: <WarningCircle size={16} weight="fill" />,
    title: 'Generation failed',
    body: 'No usable draft was produced. Generate again.',
  },
  stale: {
    tone: 'border-amber-200 bg-amber-50 text-amber-900',
    icon: <WarningCircle size={16} weight="fill" />,
    title: 'Edited after AI review',
    body: 'The caption, hashtags, poster, brand or platforms changed after the AI checks, so they no longer apply. Generate again before submitting for review.',
  },
};

const Field: React.FC<{ label: string; value: string | null }> = ({ label, value }) =>
  value ? (
    <div>
      <dt className="crm-label">{label}</dt>
      <dd className="whitespace-pre-wrap break-words text-slate-700">{value}</dd>
    </div>
  ) : null;

const ReasonList: React.FC<{ items: string[] }> = ({ items }) =>
  items.length ? (
    <ul className="mt-1 list-disc space-y-0.5 pl-4">
      {items.map((r, i) => <li key={i} className="break-words">{r}</li>)}
    </ul>
  ) : null;

export const AiGenerationPanel: React.FC<{
  content: SocialContent;
  data: DmSnapshot;
  actor: DmActor;
  ws: UseDmWorkspace;
}> = ({ content, data, actor, ws }) => {
  const { showToast } = useToast();
  const integration = useAiIntegration();
  const generations = useMemo(
    () => (data.ai_generations ?? []).filter((g) => g.content_id === content.id).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [data.ai_generations, content.id]
  );
  const latest: SocialAiGeneration | undefined =
    generations.find((g) => g.id === content.ai_generation_id) ?? generations[0];
  const [instruction, setInstruction] = useState(latest?.instruction ?? '');
  const [busy, setBusy] = useState(false);
  const aiStatus = content.ai_status ?? null;
  const generating = aiStatus === 'requested';

  // Poll while the automation is working (the result arrives via the server callback).
  const reload = ws.reload;
  useEffect(() => {
    if (!generating) return;
    const t = window.setInterval(() => void reload(), 4000);
    return () => window.clearInterval(t);
  }, [generating, reload]);

  useEffect(() => {
    setInstruction(latest?.instruction ?? '');
  }, [latest?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const owner = content.creator_id === actor.id || content.created_by === actor.id;
  const canGenerate = (isDmLead(actor) || owner) && GENERATABLE_STATUSES.includes(content.status) && !generating;

  const generate = useCallback(async () => {
    if (instruction.length > INSTRUCTION_MAX) {
      showToast(`The instruction is limited to ${INSTRUCTION_MAX} characters.`, 'error');
      return;
    }
    setBusy(true);
    try {
      const g = await socialAiClient.generate(content.id, instruction);
      showToast(g.status === 'generation_failed' ? g.error_message || 'AI generation could not start.' : 'Sent for AI generation', g.status === 'generation_failed' ? 'error' : 'success');
    } catch (err) {
      showToast(friendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  }, [content.id, instruction, showToast]);

  if (!aiStatus && !generations.length && !canGenerate) return null;
  const copy = aiStatus ? OUTCOME_COPY[aiStatus] : null;
  const draftApplied = aiStatus === 'ai_approved' || aiStatus === 'stale';

  return (
    <section className="space-y-2" aria-label="AI generation">
      <span className="crm-label flex items-center gap-1"><Lightning size={12} weight="fill" /> AI generation</span>

      {copy && (
        <div className={`rounded-lg border p-3 text-xs ${copy.tone}`} role="status">
          <p className="flex items-center gap-1.5 font-semibold">{copy.icon} {copy.title}</p>
          <p className="mt-1">{copy.body}</p>
          {latest && (
            <p className="mt-1 text-[10px] opacity-75">
              Requested {timeAgo(latest.requested_at)}
              {latest.completed_at ? ` · finished ${formatDateTime(latest.completed_at)}` : ` · times out ${formatDateTime(latest.expires_at)}`}
              {` · ${latest.brand} · ${latest.platforms.map((p) => (p === 'linkedin' ? 'LinkedIn' : 'Facebook')).join(' + ')}`}
            </p>
          )}
        </div>
      )}

      {latest && latest.status !== 'requested' && (
        <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-xs">
          <div className="flex flex-wrap gap-3">
            <span>
              <span className="font-semibold text-slate-700">Quality check: </span>
              {latest.qc_status === 'PASSED' ? (
                <span className="text-emerald-700"><CheckCircle size={12} weight="fill" className="inline" /> Passed</span>
              ) : latest.qc_status ? (
                <span className="text-rose-700">{latest.qc_status === 'REVIEW_REQUIRED' ? 'Failed' : latest.qc_status}</span>
              ) : (
                <span className="text-slate-400">not run</span>
              )}
            </span>
            <span>
              <span className="font-semibold text-slate-700">AI review: </span>
              {latest.review_status === 'APPROVED' ? (
                <span className="text-emerald-700"><CheckCircle size={12} weight="fill" className="inline" /> Approved</span>
              ) : latest.review_status === 'REJECTED' ? (
                <span className="text-rose-700">Rejected</span>
              ) : (
                <span className="text-slate-400">not run</span>
              )}
            </span>
          </div>
          {latest.qc_reasons.length > 0 && (
            <div className="text-rose-800"><span className="font-semibold">QC issues</span><ReasonList items={latest.qc_reasons} /></div>
          )}
          {(latest.review_reason || latest.review_reasons.length > 0) && (
            <div className={latest.review_status === 'REJECTED' ? 'text-rose-800' : 'text-slate-700'}>
              <span className="font-semibold">AI review notes</span>
              {latest.review_reason && <p className="mt-0.5 whitespace-pre-wrap">{latest.review_reason}</p>}
              <ReasonList items={latest.review_reasons} />
            </div>
          )}
          {latest.error_message && (
            <p className="text-rose-800"><span className="font-semibold">Error{latest.error_code ? ` (${latest.error_code})` : ''}: </span>{latest.error_message}</p>
          )}
          {(latest.caption || latest.post_topic) && (
            <details open={!draftApplied}>
              <summary className="cursor-pointer font-semibold text-slate-700">
                {draftApplied ? 'Generated draft (copied into the caption)' : 'Generated draft (not applied — blocked)'}
              </summary>
              <dl className="mt-2 grid grid-cols-1 gap-2">
                <Field label="Topic" value={latest.post_topic} />
                <Field label="Caption" value={latest.caption} />
                {latest.hashtags.length > 0 && <Field label="Hashtags" value={latest.hashtags.join(' ')} />}
                <Field label="Poster headline" value={latest.poster_headline} />
                <Field label="Poster supporting text" value={latest.poster_supporting_text} />
                <Field label="Call to action" value={latest.call_to_action} />
                <Field label="Visual design prompt" value={latest.visual_design_prompt} />
                <Field label="Image alt text" value={latest.image_alt_text} />
              </dl>
            </details>
          )}
        </div>
      )}

      {canGenerate && (
        <div className="space-y-2 rounded-lg border border-dashed border-slate-300 p-3">
          {!integration.loading && !integration.status.configured && <NotConfigured status={integration.status} />}
          <label className="crm-label" htmlFor={`ai-instr-${content.id}`}>Caption / content instruction</label>
          <textarea id={`ai-instr-${content.id}`} rows={3} className="crm-textarea" value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="What should the post say or focus on?" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-500">
              Uses this content's poster, brand and Facebook/LinkedIn selection{latest ? '. Replaces the current AI result.' : '.'}
            </span>
            <button type="button" className="crm-btn-primary h-8 shrink-0" disabled={busy || !integration.status.configured} onClick={() => void generate()}>
              {latest ? <ArrowsClockwise size={14} weight="bold" /> : <Lightning size={14} weight="fill" />} {busy ? 'Sending...' : latest ? 'Generate again' : 'Generate with AI'}
            </button>
          </div>
        </div>
      )}

      {generations.length > 1 && (
        <details className="text-[11px] text-slate-500">
          <summary className="cursor-pointer">Earlier AI attempts ({generations.length - 1})</summary>
          <ul className="mt-1 space-y-0.5">
            {generations.slice(1).map((g) => (
              <li key={g.id}>{formatDateTime(g.requested_at)} — {CONTENT_AI_STATUS_LABELS[g.status]}{g.error_message ? `: ${g.error_message}` : ''}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
};
