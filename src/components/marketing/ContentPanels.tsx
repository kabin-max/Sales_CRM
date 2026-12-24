import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  CheckCircle,
  ImageSquare,
  Info,
  PencilSimple,
  Trash,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import {
  AUTOMATED_SOCIAL_PLATFORMS,
  SOCIAL_CONTENT_STATUS_LABELS,
  SOCIAL_PLATFORMS,
  SOCIAL_PLATFORM_LABELS,
  SUPPORTED_SOCIAL_BRANDS,
  type DmActor,
  type DmSnapshot,
  type SocialContent,
  type SocialContentStatus,
  type SocialPlatform,
} from '@/types/marketing';
import {
  aiBlockReason,
  allowedContentTransitions,
  canEditContentBody,
  isAiBlocked,
  canReviewContent,
  isDmLead,
  normalizeHashtags,
  type ContentInput,
} from '@/lib/marketing/dmDomain';
import { dmService } from '@/lib/marketing/dmService';
import { ConfirmModal } from '@/components/common/ConfirmModal';
import { FormAlert } from '@/components/common/FormAlert';
import { useToast } from '@/context/ToastContext';
import {
  ActivityFeed,
  ContentStatusBadge,
  DmModal,
  formatDateTime,
  friendlyError,
  MemberChip,
  PlatformBadge,
  timeAgo,
  toLocalInput,
  type UseDmWorkspace,
} from './dmUi';
import { PostPreview, PublishingPanel, usePublishIntegration } from './SocialPublishing';
import { AiGenerationPanel, AiStatusBadge } from './SocialAiGeneration';

/** Smallest caption limit among the selected platforms. */
export function captionLimitFor(platforms: readonly SocialPlatform[]): number {
  return Math.min(...(platforms.length ? platforms : (['other'] as SocialPlatform[])).map((p) => CAPTION_LIMITS[p]));
}

const SUPPORTED_BRAND_LIST: readonly string[] = SUPPORTED_SOCIAL_BRANDS;
const isAutomatedPlatform = (p: SocialPlatform) => (AUTOMATED_SOCIAL_PLATFORMS as readonly string[]).includes(p);

/** Soft caption limits per platform (shown as guidance only). */
export const CAPTION_LIMITS: Record<SocialPlatform, number> = {
  facebook: 63206,
  instagram: 2200,
  linkedin: 3000,
  x: 280,
  tiktok: 2200,
  youtube: 5000,
  other: 5000,
};

const isImage = (url: string | null, name?: string | null) =>
  Boolean(url) && (/^data:image\//i.test(url!) || /\.(png|jpe?g|gif|webp|svg|avif)(\?|$)/i.test(name || url!));
const isVideo = (url: string | null, name?: string | null) =>
  Boolean(url) && (/^data:video\//i.test(url!) || /\.(mp4|webm|mov)(\?|$)/i.test(name || url!));

export const CreativePreview: React.FC<{ url: string | null; name?: string | null; className?: string }> = ({
  url,
  name,
  className = 'aspect-square',
}) => {
  if (!url) {
    return (
      <div className={`${className} flex w-full flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-slate-400`}>
        <ImageSquare size={28} weight="duotone" />
        <span className="mt-1 text-[11px]">No creative yet</span>
      </div>
    );
  }
  if (isVideo(url, name)) {
    return <video src={url} controls className={`${className} w-full rounded-lg bg-black object-contain`} />;
  }
  if (isImage(url, name)) {
    return <img src={url} alt={name || 'Creative'} className={`${className} w-full rounded-lg border border-slate-200 bg-slate-50 object-contain`} />;
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={`${className} flex w-full items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-xs text-blue-600 hover:underline`}>
      Open {name || 'asset'}
    </a>
  );
};

// ---------------------------------------------------------------------------
// Create / edit form
// ---------------------------------------------------------------------------

export const ContentFormModal: React.FC<{
  open: boolean;
  content?: SocialContent | null;
  data: DmSnapshot;
  actor: DmActor;
  onClose: () => void;
  onSubmit: (input: ContentInput) => Promise<boolean>;
}> = ({ open, content, data, actor, onClose, onSubmit }) => {
  const { showToast } = useToast();
  const lead = isDmLead(actor);
  const editing = Boolean(content);
  const defaultReviewer = data.members.find((m) => m.org_role === 'team_lead')?.id ?? '';
  const brands = useMemo(
    () => Array.from(new Set(data.contents.flatMap((c) => c.brands ?? [c.brand]))).filter((b) => !SUPPORTED_BRAND_LIST.includes(b)).sort(),
    [data.contents]
  );
  const fileRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    title: '',
    brands: [] as string[],
    otherBrand: '',
    platforms: ['facebook'] as SocialPlatform[],
    caption: '',
    hashtags: '',
    asset_url: '' as string,
    asset_name: '' as string,
    project_id: '',
    creator_id: '',
    reviewer_id: '',
    planned_publish_at: '',
    status: 'idea' as 'idea' | 'planned',
  });
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const existingBrands = content ? content.brands?.length ? content.brands : [content.brand] : [];
    setForm({
      title: content?.title ?? '',
      brands: existingBrands.filter((b) => SUPPORTED_BRAND_LIST.includes(b)),
      otherBrand: existingBrands.filter((b) => !SUPPORTED_BRAND_LIST.includes(b)).join(', '),
      platforms: content ? (content.platforms?.length ? content.platforms : [content.platform]) : ['facebook'],
      caption: content?.caption ?? '',
      hashtags: (content?.hashtags ?? []).join(' '),
      asset_url: content?.asset_url ?? '',
      asset_name: content?.asset_name ?? '',
      project_id: content?.project_id ?? '',
      creator_id: content?.creator_id ?? actor.id,
      reviewer_id: content?.reviewer_id ?? defaultReviewer,
      planned_publish_at: toLocalInput(content?.planned_publish_at),
      status: 'idea',
    });
    // Only when the pop-up opens: a data refresh must not discard typed text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, content?.id]);

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^(image|video)\//.test(file.type) && file.type !== 'application/pdf') {
      showToast('Upload an image, video or PDF.', 'error');
      return;
    }
    try {
      setUploading(true);
      const asset = await dmService.uploadAsset(file);
      setForm((f) => ({ ...f, asset_url: asset.url, asset_name: asset.name }));
      showToast('Creative uploaded', 'success');
    } catch (err) {
      showToast(friendlyError(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  const limit = captionLimitFor(form.platforms);
  const tagPreview = normalizeHashtagsSafe(form.hashtags);
  const selectedBrands = [
    ...form.brands,
    ...form.otherBrand.split(',').map((b) => b.trim()).filter(Boolean),
  ].filter((b, i, a) => a.findIndex((x) => x.toLowerCase() === b.toLowerCase()) === i);
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const automated = selectedBrands.some((b) => SUPPORTED_BRAND_LIST.includes(b)) && form.platforms.some(isAutomatedPlatform);
  const previewPlatforms = form.platforms.filter(isAutomatedPlatform).length ? form.platforms.filter(isAutomatedPlatform) : form.platforms.slice(0, 1);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) return setError('Title / topic is required.');
    if (!selectedBrands.length) return setError('Select at least one brand.');
    if (!form.platforms.length) return setError('Select at least one platform.');
    setBusy(true);
    const input: ContentInput = {
      title: form.title,
      brand: selectedBrands[0],
      brands: selectedBrands,
      platform: form.platforms[0],
      platforms: form.platforms,
      caption: form.caption,
      hashtags: form.hashtags,
      asset_url: form.asset_url || null,
      asset_name: form.asset_name || null,
      project_id: form.project_id || null,
      planned_publish_at: form.planned_publish_at ? new Date(form.planned_publish_at).toISOString() : null,
    };
    if (!editing) input.status = form.status;
    if (lead) {
      input.creator_id = form.creator_id || null;
      input.reviewer_id = form.reviewer_id || null;
    }
    const ok = await onSubmit(input);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <DmModal
      open={open}
      wide
      busy={busy}
      title={editing ? 'Edit Social Content' : 'New Social Content'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="crm-btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="dm-content-form" className="crm-btn-primary" disabled={busy || uploading}>
            {busy ? 'Saving...' : editing ? 'Save Changes' : 'Save Draft'}
          </button>
        </>
      }
    >
      <form id="dm-content-form" onSubmit={submit} className="grid grid-cols-1 md:grid-cols-[1fr_260px] gap-4">
        <div className="space-y-3">
          <FormAlert message={error} />
          <div>
            <label className="crm-label" htmlFor="sc-title">Title / topic *</label>
            <input id="sc-title" className="crm-input w-full" maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. AWS cost optimisation tips — carousel" autoFocus />
          </div>
          <fieldset>
            <legend className="crm-label">Brands *</legend>
            <div className="flex flex-wrap gap-1.5">
              {SUPPORTED_BRAND_LIST.map((b) => (
                <label key={b} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${form.brands.includes(b) ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
                  <input type="checkbox" className="sr-only" checked={form.brands.includes(b)} onChange={() => setForm({ ...form, brands: toggle(form.brands, b) })} />
                  {b}
                </label>
              ))}
            </div>
            <input
              id="sc-brand"
              list="sc-brand-list"
              aria-label="Other brands"
              className="crm-input mt-1.5 w-full"
              maxLength={250}
              value={form.otherBrand}
              onChange={(e) => setForm({ ...form, otherBrand: e.target.value })}
              placeholder="Other brand(s), comma separated — planned and published by hand"
            />
            <datalist id="sc-brand-list">
              {brands.map((b) => <option key={b} value={b} />)}
            </datalist>
          </fieldset>
          <fieldset>
            <legend className="crm-label">Platforms *</legend>
            <div className="flex flex-wrap gap-1.5">
              {SOCIAL_PLATFORMS.map((p) => (
                <label key={p} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${form.platforms.includes(p) ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
                  <input type="checkbox" className="sr-only" checked={form.platforms.includes(p)} onChange={() => setForm({ ...form, platforms: toggle(form.platforms, p) })} />
                  {SOCIAL_PLATFORM_LABELS[p]}
                  {isAutomatedPlatform(p) && <span className="rounded bg-emerald-100 px-1 text-[9px] font-semibold text-emerald-700">AUTO</span>}
                </label>
              ))}
            </div>
            <p className="mt-1 text-[10px] text-slate-500">
              {automated
                ? 'HulakZen, Digo Solution and Digo Academy posts on Facebook and LinkedIn can be published automatically after approval.'
                : 'Choose a Digo brand with Facebook or LinkedIn to enable automatic publishing; other combinations are planned and published by hand.'}
            </p>
          </fieldset>
          <div>
            <div className="flex items-center justify-between">
              <label className="crm-label" htmlFor="sc-caption">Caption / post copy</label>
              <span className={`text-[11px] font-mono ${form.caption.length > limit ? 'font-semibold text-rose-600' : 'text-slate-500'}`}>
                {form.caption.length}/{limit}
              </span>
            </div>
            <textarea id="sc-caption" rows={5} className="crm-textarea" value={form.caption} onChange={(e) => setForm({ ...form, caption: e.target.value })} placeholder="Write the post copy..." />
          </div>
          <div>
            <label className="crm-label" htmlFor="sc-tags">Hashtags</label>
            <input id="sc-tags" className="crm-input w-full" value={form.hashtags} onChange={(e) => setForm({ ...form, hashtags: e.target.value })} placeholder="#cloud #aws digo" />
            {tagPreview.length > 0 && <p className="mt-1 text-[11px] text-blue-600 break-words">{tagPreview.join(' ')}</p>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="crm-label" htmlFor="sc-date">Planned publishing date</label>
              <input id="sc-date" type="datetime-local" className="crm-input w-full" value={form.planned_publish_at} onChange={(e) => setForm({ ...form, planned_publish_at: e.target.value })} />
            </div>
            <div>
              <label className="crm-label" htmlFor="sc-project">Campaign / project</label>
              <select id="sc-project" className="crm-select w-full" value={form.project_id} onChange={(e) => setForm({ ...form, project_id: e.target.value })}>
                <option value="">— None —</option>
                {data.projects.map((p) => <option key={p.id} value={p.id}>{p.key} · {p.name}</option>)}
              </select>
            </div>
          </div>
          {lead ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="crm-label" htmlFor="sc-creator">Content creator</label>
                <select id="sc-creator" className="crm-select w-full" value={form.creator_id} onChange={(e) => setForm({ ...form, creator_id: e.target.value })}>
                  <option value="">Unassigned</option>
                  {data.members.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
                </select>
              </div>
              <div>
                <label className="crm-label" htmlFor="sc-reviewer">Reviewer</label>
                <select id="sc-reviewer" className="crm-select w-full" value={form.reviewer_id} onChange={(e) => setForm({ ...form, reviewer_id: e.target.value })}>
                  <option value="">Lead Marketer (default)</option>
                  {data.members.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
                </select>
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-slate-500">You are the creator. The Lead Marketer reviews and approves this content.</p>
          )}
          {!editing && (
            <div>
              <label className="crm-label" htmlFor="sc-status">Start as</label>
              <select id="sc-status" className="crm-select w-full" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as 'idea' | 'planned' })}>
                <option value="idea">Idea</option>
                <option value="planned">Planned</option>
              </select>
            </div>
          )}
        </div>
        <div className="space-y-2">
          <span className="crm-label">Creative asset / poster</span>
          <CreativePreview url={form.asset_url || null} name={form.asset_name} />
          <input ref={fileRef} type="file" accept="image/*,video/*,application/pdf" className="hidden" onChange={upload} />
          <div className="flex gap-1.5">
            <button type="button" className="crm-btn-secondary h-8 flex-1" disabled={uploading} onClick={() => fileRef.current?.click()}>
              <UploadSimple size={14} weight="bold" /> {uploading ? 'Uploading...' : form.asset_url ? 'Replace' : 'Upload'}
            </button>
            {form.asset_url && (
              <button type="button" className="crm-icon-btn h-8 w-8" aria-label="Remove creative" onClick={() => setForm({ ...form, asset_url: '', asset_name: '' })}>
                <X size={14} />
              </button>
            )}
          </div>
          <p className="text-[10px] text-slate-400">Images, video or PDF up to 10 MB. Stored with the CRM's existing media storage. Automatic publishing uses image posters.</p>
          {selectedBrands.length > 0 && (
            <div className="space-y-2 pt-2">
              <span className="crm-label">Preview</span>
              {previewPlatforms.map((p) => (
                <PostPreview
                  key={p}
                  brand={selectedBrands.find((b) => SUPPORTED_BRAND_LIST.includes(b)) ?? selectedBrands[0]}
                  platform={p}
                  caption={form.caption}
                  hashtags={tagPreview}
                  assetUrl={form.asset_url || null}
                  assetName={form.asset_name}
                />
              ))}
            </div>
          )}
        </div>
      </form>
    </DmModal>
  );
};

function normalizeHashtagsSafe(raw: string): string[] {
  try {
    return normalizeHashtags(raw);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Detail drawer
// ---------------------------------------------------------------------------

function contentActionLabel(from: SocialContentStatus, to: SocialContentStatus): string {
  if (to === 'internal_review') return 'Submit for review';
  if (to === 'scheduled') return 'Schedule';
  if (to === 'published') return 'Record manual publication';
  if (to === 'rejected') return 'Reject';
  if (to === 'approved' && from === 'failed') return 'Back to Approved';
  if (to === 'content_creation') return from === 'changes_requested' ? 'Rework content' : 'Start creating';
  if (to === 'approved' && from === 'scheduled') return 'Unschedule';
  return `Move to ${SOCIAL_CONTENT_STATUS_LABELS[to]}`;
}

export const ContentDetailDrawer: React.FC<{
  contentId: string;
  data: DmSnapshot;
  actor: DmActor;
  ws: UseDmWorkspace;
  onClose: () => void;
}> = ({ contentId, data, actor, ws, onClose }) => {
  const content = data.contents.find((c) => c.id === contentId) ?? null;
  const integration = usePublishIntegration();
  const targets = useMemo(() => (data.publish_targets ?? []).filter((t) => t.content_id === contentId), [data.publish_targets, contentId]);
  const [reviewNote, setReviewNote] = useState('');
  const [comment, setComment] = useState('');
  const [publishUrl, setPublishUrl] = useState('');
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const { showToast } = useToast();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editing && !confirmDelete && !confirmPublish) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, confirmDelete, confirmPublish, onClose]);

  const comments = useMemo(() => data.comments.filter((c) => c.entity_type === 'content' && c.entity_id === contentId), [data.comments, contentId]);
  const activities = useMemo(() => data.activities.filter((a) => a.entity_type === 'content' && a.entity_id === contentId), [data.activities, contentId]);

  const wrap = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  if (!content) {
    return (
      <Shell onClose={onClose}>
        <div className="crm-empty"><p className="text-xs text-slate-500">This content no longer exists or you no longer have access.</p></div>
      </Shell>
    );
  }

  const lead = isDmLead(actor);
  const reviewer = canReviewContent(actor, content);
  const editable = canEditContentBody(actor, content);
  const transitions = allowedContentTransitions(actor, content).filter(
    // review decisions from internal_review are handled by the review panel
    (s) => !(content.status === 'internal_review' && reviewer && (s === 'approved' || s === 'changes_requested'))
  );
  const inFlight = content.status === 'queued' || content.status === 'publishing';
  const canDelete = !inFlight && (lead || (content.created_by === actor.id && (content.status === 'idea' || content.status === 'planned')));
  const contentPlatforms = content.platforms?.length ? content.platforms : [content.platform];
  const contentBrands = content.brands?.length ? content.brands : [content.brand];
  const verifiedPublished = targets.some((t) => t.status === 'published');
  const project = content.project_id ? data.projects.find((p) => p.id === content.project_id) : null;

  const move = (to: SocialContentStatus) => {
    if (to === 'published') {
      setConfirmPublish(true);
      return;
    }
    if ((to === 'changes_requested' || to === 'rejected') && !reviewNote.trim()) {
      showToast('Add feedback explaining the decision.', 'error');
      return;
    }
    void wrap(() =>
      ws.run(
        { type: 'content.move', id: content.id, status: to, note: to === 'changes_requested' || to === 'rejected' ? reviewNote : undefined },
        `Moved to ${SOCIAL_CONTENT_STATUS_LABELS[to]}`
      )
    );
  };

  const review = (decision: 'approve' | 'request_changes' | 'reject') => {
    if (decision !== 'approve' && !reviewNote.trim()) {
      showToast(decision === 'reject' ? 'Add the reason for rejecting this post.' : 'Add feedback explaining the requested changes.', 'error');
      return;
    }
    void wrap(() =>
      ws.run(
        { type: 'content.review', id: content.id, decision, note: reviewNote },
        decision === 'approve' ? 'Content approved' : decision === 'reject' ? 'Content rejected' : 'Changes requested'
      ).then((r) => {
        if (r) setReviewNote('');
      })
    );
  };

  const limit = captionLimitFor(contentPlatforms);

  return (
    <Shell
      onClose={onClose}
      actions={
        <>
          {editable && (
            <button type="button" className="crm-icon-btn" title="Edit content" onClick={() => setEditing(true)}>
              <PencilSimple size={15} weight="bold" />
            </button>
          )}
          {canDelete && (
            <button type="button" className="crm-icon-btn hover:bg-rose-50 hover:text-rose-600" title="Delete content" onClick={() => setConfirmDelete(true)}>
              <Trash size={15} weight="bold" />
            </button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <ContentStatusBadge status={content.status} />
            {contentPlatforms.map((p) => <PlatformBadge key={p} platform={p} />)}
            {contentBrands.map((b) => <span key={b} className="crm-badge crm-badge-neutral">{b}</span>)}
            <AiStatusBadge status={content.ai_status} />
          </div>
          <h2 className="mt-2 text-base font-semibold text-slate-900 break-words">{content.title}</h2>
          {project && <p className="text-xs text-slate-500">Campaign: {project.key} · {project.name}</p>}
        </div>

        {(content.status === 'changes_requested' || content.status === 'rejected') && content.review_note && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <p className="font-semibold">{content.status === 'rejected' ? 'Rejected' : 'Changes requested'}</p>
            <p className="mt-1 whitespace-pre-wrap">{content.review_note}</p>
          </div>
        )}
        {content.approved_at && (
          <p className="flex items-center gap-1 text-xs text-emerald-700">
            <CheckCircle size={14} weight="fill" /> Approved by {ws.membersById.get(content.approved_by || '')?.full_name || 'reviewer'} · {formatDateTime(content.approved_at)}
          </p>
        )}
        {content.status === 'published' && !verifiedPublished && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
            <p className="font-semibold">Marked as published {formatDateTime(content.published_at)}</p>
            {content.published_url ? (
              <a href={content.published_url} target="_blank" rel="noopener noreferrer" className="break-all text-blue-700 hover:underline">{content.published_url}</a>
            ) : (
              <p className="text-emerald-700/80">No live post link recorded.</p>
            )}
            <p className="mt-1 text-[11px] text-emerald-700/80">Recorded manually — not posted or verified by the publishing automation.</p>
          </div>
        )}

        <AiGenerationPanel content={content} data={data} actor={actor} ws={ws} />

        {isAiBlocked(content) && ['internal_review', 'approved', 'scheduled'].includes(content.status) && (
          <p className="flex items-start gap-1 rounded-lg bg-rose-50 p-2.5 text-[11px] text-rose-800">
            <Info size={12} className="mt-0.5 shrink-0" /> {aiBlockReason(content)} Approval and publishing are blocked.
          </p>
        )}

        {/* Review panel */}
        {reviewer && content.status === 'internal_review' && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 space-y-2">
            <p className="text-xs font-semibold text-amber-900">Awaiting your review</p>
            <textarea className="crm-textarea" rows={2} value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} placeholder="Feedback (required when requesting changes or rejecting)" />
            <div className="flex flex-wrap gap-2">
              <button type="button" className="crm-btn-primary h-8" disabled={busy || isAiBlocked(content)} title={isAiBlocked(content) ? aiBlockReason(content) : undefined} onClick={() => review('approve')}>
                <CheckCircle size={14} weight="bold" /> Approve
              </button>
              <button type="button" className="crm-btn-secondary h-8 border-rose-200 text-rose-700 hover:bg-rose-50" disabled={busy} onClick={() => review('request_changes')}>
                <ArrowCounterClockwise size={14} weight="bold" /> Request changes
              </button>
              <button type="button" className="crm-btn-secondary h-8 border-rose-200 text-rose-700 hover:bg-rose-50" disabled={busy} onClick={() => review('reject')}>
                <X size={14} weight="bold" /> Reject
              </button>
            </div>
          </div>
        )}

        {transitions.length > 0 && (
          <div className="space-y-2">
            <span className="crm-label">Workflow</span>
            {transitions.includes('changes_requested') && content.status !== 'internal_review' && (
              <textarea className="crm-textarea" rows={2} value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} placeholder="Feedback if sending back for changes" />
            )}
            <div className="flex flex-wrap gap-1.5">
              {transitions.map((to) => (
                <button
                  key={to}
                  type="button"
                  disabled={busy}
                  onClick={() => move(to)}
                  className={to === 'internal_review' || to === 'scheduled' ? 'crm-btn-primary h-8' : 'crm-btn-secondary h-8'}
                >
                  {contentActionLabel(content.status, to)}
                </button>
              ))}
            </div>
            {transitions.includes('scheduled') && !content.planned_publish_at && (
              <p className="flex items-center gap-1 text-[11px] text-amber-700"><Info size={12} /> Set a planned publishing date before scheduling.</p>
            )}
          </div>
        )}

        {(['approved', 'scheduled', 'queued', 'publishing', 'published', 'partially_published', 'failed'].includes(content.status) || targets.length > 0) && (
          <PublishingPanel content={content} targets={targets} actor={actor} integration={integration.status} />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-4">
          <CreativePreview url={content.asset_url} name={content.asset_name} />
          <div className="space-y-2 text-xs">
            <div>
              <span className="crm-label">Caption</span>
              {content.caption ? (
                <p className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-slate-700 break-words">{content.caption}</p>
              ) : (
                <p className="text-slate-400">No caption yet.</p>
              )}
              <p className={`mt-1 text-[10px] font-mono ${content.caption.length > limit ? 'text-rose-600' : 'text-slate-400'}`}>
                {content.caption.length}/{limit} characters ({contentPlatforms.map((p) => SOCIAL_PLATFORM_LABELS[p]).join(', ')})
              </p>
            </div>
            {content.hashtags.length > 0 && <p className="text-blue-600 break-words">{content.hashtags.join(' ')}</p>}
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-3 text-xs">
          <div><dt className="crm-label">Creator</dt><dd><MemberChip member={content.creator_id ? ws.membersById.get(content.creator_id) : null} /></dd></div>
          <div><dt className="crm-label">Reviewer</dt><dd><MemberChip member={content.reviewer_id ? ws.membersById.get(content.reviewer_id) : null} fallback="Lead Marketer" /></dd></div>
          <div><dt className="crm-label">Planned publish</dt><dd className="text-slate-700">{formatDateTime(content.planned_publish_at)}</dd></div>
          <div><dt className="crm-label">Updated</dt><dd className="text-slate-700">{formatDateTime(content.updated_at)}</dd></div>
        </dl>

        <div>
          <span className="crm-label">Comments ({comments.length})</span>
          <div className="space-y-2">
            {comments.map((c) => (
              <div key={c.id} className={`rounded-lg border p-2.5 text-xs ${c.kind === 'review' ? 'border-amber-200 bg-amber-50' : 'border-slate-200'}`}>
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-slate-800">{c.author_name}</span>
                  <span className="text-[10px] text-slate-400">{timeAgo(c.created_at)}</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-slate-700 break-words">{c.body}</p>
              </div>
            ))}
          </div>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!comment.trim()) return;
              void wrap(() =>
                ws.run({ type: 'comment.add', entity_type: 'content', entity_id: content.id, body: comment }, 'Comment added').then((r) => {
                  if (r) setComment('');
                })
              );
            }}
          >
            <input className="crm-input flex-1" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment..." aria-label="New comment" />
            <button type="submit" className="crm-btn-primary h-9" disabled={busy || !comment.trim()}>Post</button>
          </form>
        </div>

        <div>
          <span className="crm-label">Activity history</span>
          <ActivityFeed activities={activities} membersById={ws.membersById} limit={50} />
        </div>
      </div>

      <ContentFormModal
        open={editing}
        content={content}
        data={data}
        actor={actor}
        onClose={() => setEditing(false)}
        onSubmit={async (input) => {
          const { status: _status, ...patch } = input;
          return Boolean(await ws.run({ type: 'content.update', id: content.id, patch }, 'Content updated'));
        }}
      />
      <DmModal
        open={confirmPublish}
        title="Mark as published"
        onClose={() => setConfirmPublish(false)}
        busy={busy}
        footer={
          <>
            <button type="button" className="crm-btn-secondary" onClick={() => setConfirmPublish(false)} disabled={busy}>Cancel</button>
            <button
              type="button"
              className="crm-btn-primary"
              disabled={busy}
              onClick={() =>
                void wrap(() =>
                  ws.run({ type: 'content.move', id: content.id, status: 'published', published_url: publishUrl.trim() || null }, 'Recorded as published').then((r) => {
                    if (r) {
                      setConfirmPublish(false);
                      setPublishUrl('');
                    }
                  })
                )
              }
            >
              Confirm
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <p className="rounded-lg bg-amber-50 p-2.5 text-amber-800">
            This only records that the post was published by hand on{' '}
            {contentPlatforms.map((p) => SOCIAL_PLATFORM_LABELS[p]).join(', ')} — nothing is posted, and it is not a verified
            platform result. Use <strong>Publish now</strong> to publish through the automation.
          </p>
          <div>
            <label className="crm-label" htmlFor="sc-live-url">Live post URL (optional)</label>
            <input id="sc-live-url" className="crm-input w-full" value={publishUrl} onChange={(e) => setPublishUrl(e.target.value)} placeholder="https://..." />
          </div>
        </div>
      </DmModal>
      <ConfirmModal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={async () => {
          const ok = await ws.run({ type: 'content.delete', id: content.id }, 'Content deleted');
          setConfirmDelete(false);
          if (ok) onClose();
        }}
        title="Delete content?"
        message={`"${content.title}" and its comments will be permanently removed.`}
        confirmLabel="Delete"
      />
    </Shell>
  );
};

const Shell: React.FC<{ onClose: () => void; actions?: React.ReactNode; children: React.ReactNode }> = ({ onClose, actions, children }) => (
  <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label="Social content details">
    <button type="button" className="absolute inset-0 bg-slate-900/30" aria-label="Close panel" onClick={onClose} />
    <aside className="relative flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
        <span className="text-xs font-semibold text-slate-500">Social Media Content</span>
        <div className="flex items-center gap-1">
          {actions}
          <button type="button" className="crm-icon-btn" onClick={onClose} aria-label="Close"><X size={15} weight="bold" /></button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
    </aside>
  </div>
);
