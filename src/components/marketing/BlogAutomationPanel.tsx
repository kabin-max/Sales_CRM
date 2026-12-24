import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  CheckCircle,
  Copy,
  Eye,
  ImageSquare,
  Info,
  MagicWand,
  PencilSimple,
  Lightning,
  Trash,
  UploadSimple,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { useToast } from '@/context/ToastContext';
import { cmsService } from '@/lib/cmsService';
import { base64ToFile, blogAiClient, BLOG_AI_UNAVAILABLE, type BlogAiStatus, type BlogBrief } from '@/lib/marketing/blogAiClient';
import {
  draftHtml,
  draftQuality,
  EMPTY_BRIEF,
  generateDraft,
  loadSavedDraft,
  regenerateSection,
  regenerateSeo,
  saveDraft,
  toEditorPayload,
  transferBlocker,
  type BlogDraft,
  type EditorPayload,
  type GenerationProgress,
} from '@/lib/marketing/blogAutomation';

const lenTone = (len: number, min: number, max: number) => (len >= min && len <= max ? 'text-emerald-600' : 'text-amber-600');

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong. Try again.';
}

export const BlogAutomationPanel: React.FC<{
  open: boolean;
  userId: string;
  /** True when the editor already has a title or content (asks before replacing). */
  editorHasContent: boolean;
  onClose: () => void;
  onApply: (payload: EditorPayload) => void;
}> = ({ open, userId, editorHasContent, onClose, onApply }) => {
  const { showToast } = useToast();
  const [status, setStatus] = useState<BlogAiStatus | null>(null);
  const [brief, setBrief] = useState<BlogBrief>(EMPTY_BRIEF);
  const [secondary, setSecondary] = useState('');
  const [draft, setDraft] = useState<BlogDraft | null>(null);
  const [progress, setProgress] = useState<GenerationProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const [sectionBusy, setSectionBusy] = useState<number | null>(null);
  const [sectionInstr, setSectionInstr] = useState<Record<number, string>>({});
  const [seoBusy, setSeoBusy] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const stopRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Restore the working draft once per open.
  useEffect(() => {
    if (!open) return;
    const saved = loadSavedDraft(userId);
    if (saved) {
      setDraft(saved);
      setBrief({ ...saved.brief, instructions: saved.brief.instructions || EMPTY_BRIEF.instructions });
      setSecondary(saved.brief.secondary_keywords.join(', '));
    }
    blogAiClient.status().then(setStatus).catch(() => setStatus(BLOG_AI_UNAVAILABLE));
  }, [open, userId]);

  // Keep the draft safe while the user edits.
  useEffect(() => {
    if (draft && !running) saveDraft(userId, draft);
  }, [draft, running, userId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmReplace) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, confirmReplace]);

  const quality = useMemo(() => (draft && draft.sections.some((s) => s.markdown) ? draftQuality(draft) : null), [draft]);
  const html = useMemo(() => (draft ? draftHtml(draft) : ''), [draft]);

  if (!open) return null;

  const configured = Boolean(status?.configured);
  const fullBrief = (): BlogBrief => ({ ...brief, secondary_keywords: secondary.split(',').map((s) => s.trim()).filter(Boolean) });

  const start = async () => {
    const b = fullBrief();
    if (!b.topic.trim()) return setFatal('Enter the blog topic.');
    if (!b.primary_keyword.trim()) return setFatal('Enter the primary SEO keyword.');
    setFatal(null);
    setRunning(true);
    stopRef.current = false;
    try {
      const final = await generateDraft(blogAiClient, b, (d, p) => {
        setDraft(d);
        setProgress(p);
      }, () => stopRef.current);
      setDraft(final);
      saveDraft(userId, final);
      const failed = final.sections.filter((s) => s.state === 'error').length;
      showToast(failed ? `Draft ready — ${failed} section(s) need regenerating` : 'Draft ready for review', failed ? 'info' : 'success');
    } catch (err) {
      setFatal(errorText(err));
      setDraft((d) => (d && d.sections.length ? d : null));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const patchDraft = (fn: (d: BlogDraft) => BlogDraft) => setDraft((d) => (d ? { ...fn(d), updated_at: new Date().toISOString() } : d));
  const patchSeo = (patch: Partial<NonNullable<BlogDraft['seo']>>) =>
    patchDraft((d) => (d.seo ? { ...d, seo: { ...d.seo, ...patch } } : d));

  const regenSection = async (i: number) => {
    if (!draft) return;
    setSectionBusy(i);
    try {
      setDraft(await regenerateSection(blogAiClient, draft, i, sectionInstr[i] ?? ''));
      setSectionInstr((m) => ({ ...m, [i]: '' }));
      showToast('Section regenerated', 'success');
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setSectionBusy(null);
    }
  };

  const regenSeo = async () => {
    if (!draft) return;
    setSeoBusy(true);
    try {
      setDraft(await regenerateSeo(blogAiClient, draft));
      showToast('SEO metadata regenerated', 'success');
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setSeoBusy(false);
    }
  };

  const uploadImage = async (file: File) => {
    if (!file.type.startsWith('image/')) return showToast('Choose an image file.', 'error');
    if (file.size > 10 * 1024 * 1024) return showToast('Image is too large (max 10 MB).', 'error');
    setImageBusy(true);
    try {
      const url = await cmsService.uploadBlogImage(file, 'blog-posts');
      patchDraft((d) => ({ ...d, featured_image_url: url }));
      showToast('Featured image uploaded', 'success');
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setImageBusy(false);
    }
  };

  const generateImage = async () => {
    if (!draft?.seo?.image_prompt) return;
    setImageBusy(true);
    try {
      const img = await blogAiClient.image(draft.seo.image_prompt);
      const name = `${(draft.seo.slug || 'featured').slice(0, 60)}.png`;
      const url = await cmsService.uploadBlogImage(base64ToFile(img.base64, img.content_type, name), 'blog-posts');
      patchDraft((d) => ({ ...d, featured_image_url: url }));
      showToast('Featured image generated and uploaded', 'success');
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setImageBusy(false);
    }
  };

  const apply = () => {
    if (!draft) return;
    try {
      onApply(toEditorPayload(draft));
      setConfirmReplace(false);
    } catch (err) {
      showToast(errorText(err), 'error');
    }
  };

  const blocker = draft ? transferBlocker(draft) : 'Generate a draft first.';
  const reset = () => {
    stopRef.current = true;
    setDraft(null);
    saveDraft(userId, null);
    setFatal(null);
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label="Blog Automation">
      <button type="button" className="absolute inset-0 bg-slate-900/30" aria-label="Close Blog Automation" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-2">
            <Lightning size={18} weight="fill" className="text-blue-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Blog Automation</h2>
              <p className="text-[11px] text-slate-500">AI drafts an article for you to review. Nothing is saved or published until you use the editor's buttons.</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {draft && !running && (
              <button type="button" className="crm-btn-ghost h-8 text-xs" onClick={reset} title="Discard this draft and start again">
                <ArrowCounterClockwise size={14} weight="bold" /> Start over
              </button>
            )}
            <button type="button" className="crm-icon-btn" onClick={onClose} aria-label="Close"><X size={15} weight="bold" /></button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {status && !configured && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" role="status">
              <WarningCircle size={15} weight="bold" className="mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">AI provider not configured</p>
                <p className="mt-0.5 text-amber-800">
                  An administrator must set the AI credentials on the server{status.missing.length ? ` (missing: ${status.missing.join(', ')})` : ''}. You can still
                  write the post manually in the editor.
                </p>
              </div>
            </div>
          )}
          {status?.configured && status.model && <p className="text-[11px] text-slate-400">Model: {status.model}</p>}
          {fatal && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700" role="alert">{fatal}</p>}

          {/* ---------------- Brief ---------------- */}
          {!draft && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void start();
              }}
            >
              <div>
                <label className="crm-label" htmlFor="ba-topic">Blog topic *</label>
                <input id="ba-topic" className="crm-input w-full" maxLength={300} value={brief.topic} onChange={(e) => setBrief({ ...brief, topic: e.target.value })} placeholder="e.g. How small businesses can cut AWS costs" autoFocus />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="crm-label" htmlFor="ba-site">Target brand / website</label>
                  <select id="ba-site" className="crm-select w-full" value={brief.website} onChange={(e) => setBrief({ ...brief, website: e.target.value as BlogBrief['website'] })}>
                    <option value="digo_solution">Digo Solution</option>
                    <option value="digo_academy">Digo Academy</option>
                    <option value="both">Both websites</option>
                  </select>
                </div>
                <div>
                  <label className="crm-label" htmlFor="ba-lang">Article language</label>
                  <input id="ba-lang" className="crm-input w-full" maxLength={40} value={brief.language} onChange={(e) => setBrief({ ...brief, language: e.target.value })} />
                </div>
                <div>
                  <label className="crm-label" htmlFor="ba-kw">Primary SEO keyword *</label>
                  <input id="ba-kw" className="crm-input w-full" maxLength={80} value={brief.primary_keyword} onChange={(e) => setBrief({ ...brief, primary_keyword: e.target.value })} placeholder="e.g. aws cost optimization" />
                </div>
                <div>
                  <label className="crm-label" htmlFor="ba-kw2">Secondary keywords</label>
                  <input id="ba-kw2" className="crm-input w-full" value={secondary} onChange={(e) => setSecondary(e.target.value)} placeholder="comma separated" />
                </div>
                <div>
                  <label className="crm-label" htmlFor="ba-aud">Target audience</label>
                  <input id="ba-aud" className="crm-input w-full" maxLength={300} value={brief.audience} onChange={(e) => setBrief({ ...brief, audience: e.target.value })} placeholder="Leave empty to use the usual audience for this website" />
                </div>
                <div>
                  <label className="crm-label" htmlFor="ba-len">Article length</label>
                  <select id="ba-len" className="crm-select w-full" value={brief.length} onChange={(e) => setBrief({ ...brief, length: e.target.value as BlogBrief['length'] })}>
                    <option value="short">Short (600–900 words)</option>
                    <option value="medium">Medium (1,000–1,500 words)</option>
                    <option value="long">Long (1,800–2,600 words)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="crm-label" htmlFor="ba-instr">Content instructions</label>
                <textarea id="ba-instr" rows={7} className="crm-textarea" maxLength={2000} value={brief.instructions} onChange={(e) => setBrief({ ...brief, instructions: e.target.value })} placeholder="Leave empty to use the standard instructions" />
                <p className="mt-1 text-[11px] text-slate-500">These standard instructions work for most articles. Change them only if you need something specific.</p>
              </div>
              <div>
                <label className="crm-label" htmlFor="ba-outline">Article outline (optional)</label>
                <textarea id="ba-outline" rows={3} className="crm-textarea" maxLength={3000} value={brief.outline_hint} onChange={(e) => setBrief({ ...brief, outline_hint: e.target.value })} placeholder="One heading per line if you already know the structure" />
              </div>
              <p className="flex items-start gap-1 text-[11px] text-slate-500">
                <Info size={12} className="mt-0.5 shrink-0" />
                The AI is told not to invent statistics, sources or links. Always check facts before publishing.
              </p>
              <button type="submit" className="crm-btn-primary" disabled={!configured || running}>
                <MagicWand size={15} weight="bold" /> Generate draft
              </button>
            </form>
          )}

          {/* ---------------- Progress ---------------- */}
          {running && progress && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3" aria-live="polite">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                <span>{progress.label}</span>
                <span className="tabular-nums">{progress.done}/{progress.total}</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-blue-100">
                <div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${Math.round((progress.done / Math.max(progress.total, 1)) * 100)}%` }} />
              </div>
              <button type="button" className="crm-btn-ghost mt-2 h-7 text-xs" onClick={() => (stopRef.current = true)}>Stop after this step</button>
            </div>
          )}

          {/* ---------------- Review ---------------- */}
          {draft && draft.titles.length > 0 && (
            <div className="space-y-4">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                <button type="button" onClick={() => setView('edit')} className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs ${view === 'edit' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'}`}>
                  <PencilSimple size={13} /> Review &amp; edit
                </button>
                <button type="button" onClick={() => setView('preview')} className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs ${view === 'preview' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'}`}>
                  <Eye size={13} /> Preview
                </button>
              </div>

              {view === 'preview' ? (
                <article className="rounded-lg border border-slate-200 p-4">
                  {draft.featured_image_url && <img src={draft.featured_image_url} alt={draft.seo?.image_alt || ''} className="mb-3 aspect-video w-full rounded-lg object-cover" />}
                  <h1 className="font-display text-2xl font-bold text-slate-900">{draft.title}</h1>
                  <div className="blog-editor-canvas mt-3 text-sm leading-relaxed text-slate-800" dangerouslySetInnerHTML={{ __html: html }} />
                </article>
              ) : (
                <>
                  {draft.topic_warning && (
                    <p className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" role="alert">
                      <WarningCircle size={15} weight="bold" className="mt-0.5 shrink-0" />
                      <span>Check the topic name before using this draft: {draft.topic_warning}</span>
                    </p>
                  )}
                  {/* Titles */}
                  <section className="space-y-2">
                    <span className="crm-label">Title (H1)</span>
                    <div className="space-y-1">
                      {draft.titles.map((t) => (
                        <label key={t} className="flex cursor-pointer items-start gap-2 text-xs text-slate-700">
                          <input type="radio" name="ba-title" className="mt-0.5" checked={draft.title === t} onChange={() => patchDraft((d) => ({ ...d, title: t }))} />
                          <span>{t}</span>
                        </label>
                      ))}
                    </div>
                    <input aria-label="Article title" className="crm-input w-full font-semibold" maxLength={200} value={draft.title} onChange={(e) => patchDraft((d) => ({ ...d, title: e.target.value }))} />
                    {draft.search_intent && <p className="text-[11px] text-slate-500">Search intent: {draft.search_intent}</p>}
                  </section>

                  {/* Quality */}
                  {quality && (
                    <section className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                        <span>Content quality check</span>
                        <span className={`crm-badge ${quality.score >= 80 ? 'crm-badge-emerald' : quality.score >= 50 ? 'crm-badge-amber' : 'crm-badge-rose'}`}>Score: {quality.score}%</span>
                      </div>
                      {quality.checks.map((c) => (
                        <div key={c.id} className="flex items-start gap-1.5 text-[11px]">
                          {c.ok ? <CheckCircle weight="fill" size={13} className="mt-0.5 shrink-0 text-emerald-600" /> : <Info weight="fill" size={13} className={`mt-0.5 shrink-0 ${c.severity === 'error' ? 'text-rose-600' : 'text-amber-500'}`} />}
                          <span className={c.ok ? 'text-slate-700' : 'text-slate-600'}>{c.label}</span>
                        </div>
                      ))}
                      {quality.claims_to_verify.length > 0 && (
                        <ul className="mt-1 list-disc pl-5 text-[11px] text-amber-800">
                          {quality.claims_to_verify.map((c) => <li key={c}>{c}</li>)}
                        </ul>
                      )}
                    </section>
                  )}

                  {/* Sections */}
                  <section className="space-y-3">
                    <span className="crm-label">Article sections (H2)</span>
                    {draft.sections.map((s, i) => (
                      <div key={i} className={`rounded-lg border p-3 space-y-2 ${s.state === 'error' ? 'border-rose-200' : 'border-slate-200'}`}>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-mono text-slate-400">{i + 1}</span>
                          <input aria-label={`Section ${i + 1} heading`} className="crm-input flex-1 font-semibold" maxLength={120} value={s.heading} onChange={(e) => patchDraft((d) => ({ ...d, sections: d.sections.map((x, j) => (j === i ? { ...x, heading: e.target.value } : x)) }))} />
                          <button type="button" className="crm-icon-btn hover:bg-rose-50 hover:text-rose-600" title="Remove section" disabled={running || draft.sections.length <= 1} onClick={() => patchDraft((d) => ({ ...d, sections: d.sections.filter((_, j) => j !== i) }))}>
                            <Trash size={14} />
                          </button>
                        </div>
                        {s.state === 'generating' ? (
                          <div className="h-24 crm-skeleton" />
                        ) : (
                          <textarea aria-label={`Section ${i + 1} text`} rows={8} className="crm-textarea font-mono text-[12px]" value={s.markdown} onChange={(e) => patchDraft((d) => ({ ...d, sections: d.sections.map((x, j) => (j === i ? { ...x, markdown: e.target.value, state: 'done' } : x)) }))} placeholder={s.state === 'pending' ? 'Not generated yet' : ''} />
                        )}
                        {s.state === 'error' && <p className="text-[11px] text-rose-700">{s.error || 'Generation failed.'}</p>}
                        <div className="flex flex-wrap items-center gap-2">
                          <input className="crm-input h-8 flex-1 min-w-[12rem] text-xs" placeholder="Optional instruction, e.g. add a checklist" value={sectionInstr[i] ?? ''} onChange={(e) => setSectionInstr((m) => ({ ...m, [i]: e.target.value }))} aria-label={`Instruction for section ${i + 1}`} />
                          <button type="button" className="crm-btn-secondary h-8 text-xs" disabled={running || sectionBusy !== null || !configured} onClick={() => void regenSection(i)}>
                            <ArrowClockwise size={13} weight="bold" className={sectionBusy === i ? 'animate-spin' : ''} /> {sectionBusy === i ? 'Regenerating…' : 'Regenerate'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </section>

                  {/* SEO */}
                  <section className="space-y-3 rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between">
                      <span className="crm-label mb-0">SEO metadata</span>
                      <button type="button" className="crm-btn-secondary h-8 text-xs" disabled={running || seoBusy || !configured} onClick={() => void regenSeo()}>
                        <ArrowClockwise size={13} weight="bold" className={seoBusy ? 'animate-spin' : ''} /> {draft.seo ? 'Regenerate SEO' : 'Generate SEO'}
                      </button>
                    </div>
                    {draft.seo_error && <p className="text-[11px] text-rose-700">{draft.seo_error}</p>}
                    {draft.seo && (
                      <>
                        <div>
                          <div className="flex items-center justify-between">
                            <label className="crm-label" htmlFor="ba-mt">Meta title</label>
                            <span className={`text-[11px] font-mono ${lenTone(draft.seo.meta_title.length, 50, 60)}`}>{draft.seo.meta_title.length}/60</span>
                          </div>
                          <input id="ba-mt" className="crm-input w-full" value={draft.seo.meta_title} onChange={(e) => patchSeo({ meta_title: e.target.value })} />
                        </div>
                        <div>
                          <div className="flex items-center justify-between">
                            <label className="crm-label" htmlFor="ba-md">Meta description</label>
                            <span className={`text-[11px] font-mono ${lenTone(draft.seo.meta_description.length, 120, 160)}`}>{draft.seo.meta_description.length}/160</span>
                          </div>
                          <textarea id="ba-md" rows={2} className="crm-textarea" value={draft.seo.meta_description} onChange={(e) => patchSeo({ meta_description: e.target.value })} />
                        </div>
                        <div>
                          <label className="crm-label" htmlFor="ba-slug">URL slug</label>
                          <div className="flex items-center gap-1 text-xs font-mono text-slate-500">
                            /blog/
                            <input id="ba-slug" className="crm-input flex-1 font-mono" value={draft.seo.slug} onChange={(e) => patchSeo({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} />
                          </div>
                        </div>

                        <div className="space-y-2">
                          <span className="crm-label">FAQs</span>
                          {draft.seo.faqs.length === 0 && <p className="text-[11px] text-slate-500">No FAQs for this article.</p>}
                          {draft.seo.faqs.map((f, i) => (
                            <div key={i} className="space-y-1 rounded-md border border-slate-100 p-2">
                              <div className="flex gap-2">
                                <input aria-label={`FAQ ${i + 1} question`} className="crm-input flex-1 text-xs font-semibold" value={f.question} onChange={(e) => patchSeo({ faqs: draft.seo!.faqs.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)) })} />
                                <button type="button" className="crm-icon-btn hover:bg-rose-50 hover:text-rose-600" title="Remove FAQ" onClick={() => patchSeo({ faqs: draft.seo!.faqs.filter((_, j) => j !== i) })}><Trash size={13} /></button>
                              </div>
                              <textarea aria-label={`FAQ ${i + 1} answer`} rows={2} className="crm-textarea text-xs" value={f.answer} onChange={(e) => patchSeo({ faqs: draft.seo!.faqs.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)) })} />
                            </div>
                          ))}
                        </div>
                        <div>
                          <label className="crm-label" htmlFor="ba-cta">Call to action</label>
                          <input id="ba-cta" className="crm-input w-full" value={draft.seo.cta} onChange={(e) => patchSeo({ cta: e.target.value })} />
                        </div>

                        {(draft.seo.internal_links.length > 0 || draft.seo.external_sources.length > 0) && (
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-[11px]">
                            <div>
                              <span className="crm-label">Internal linking suggestions</span>
                              <ul className="list-disc space-y-0.5 pl-4 text-slate-700">
                                {draft.seo.internal_links.map((l, i) => <li key={i}><strong>{l.anchor_text}</strong> → {l.target_topic}</li>)}
                              </ul>
                            </div>
                            <div>
                              <span className="crm-label">Sources to cite (find and verify)</span>
                              <ul className="list-disc space-y-0.5 pl-4 text-slate-700">
                                {draft.seo.external_sources.map((s, i) => <li key={i}>{s.description} <span className="text-slate-400">({s.source_type})</span></li>)}
                              </ul>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </section>

                  {/* Featured image */}
                  <section className="space-y-2 rounded-lg border border-slate-200 p-3">
                    <span className="crm-label">Featured image</span>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[200px_1fr]">
                      <div className="aspect-video overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                        {draft.featured_image_url ? (
                          <img src={draft.featured_image_url} alt={draft.seo?.image_alt || ''} className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex h-full items-center justify-center text-slate-400"><ImageSquare size={24} /></div>
                        )}
                      </div>
                      <div className="space-y-2">
                        {draft.seo && (
                          <>
                            <div>
                              <div className="flex items-center justify-between">
                                <label className="crm-label" htmlFor="ba-prompt">Image prompt</label>
                                <button type="button" className="text-[11px] text-blue-600 hover:underline inline-flex items-center gap-0.5" onClick={() => void navigator.clipboard?.writeText(draft.seo!.image_prompt).then(() => showToast('Prompt copied', 'success'))}>
                                  <Copy size={11} /> Copy
                                </button>
                              </div>
                              <textarea id="ba-prompt" rows={2} className="crm-textarea text-xs" value={draft.seo.image_prompt} onChange={(e) => patchSeo({ image_prompt: e.target.value })} />
                            </div>
                            <div>
                              <div className="flex items-center justify-between">
                                <label className="crm-label" htmlFor="ba-alt">Image alt text</label>
                                <span className={`text-[11px] font-mono ${draft.seo.image_alt.length <= 125 ? 'text-slate-400' : 'text-amber-600'}`}>{draft.seo.image_alt.length}/125</span>
                              </div>
                              <input id="ba-alt" className="crm-input w-full text-xs" value={draft.seo.image_alt} onChange={(e) => patchSeo({ image_alt: e.target.value })} />
                            </div>
                          </>
                        )}
                        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void uploadImage(f); }} />
                        <div className="flex flex-wrap gap-1.5">
                          <button type="button" className="crm-btn-secondary h-8 text-xs" disabled={imageBusy} onClick={() => fileRef.current?.click()}>
                            <UploadSimple size={13} weight="bold" /> {imageBusy ? 'Working…' : 'Upload image'}
                          </button>
                          {status?.image_generation ? (
                            <button type="button" className="crm-btn-secondary h-8 text-xs" disabled={imageBusy || !draft.seo?.image_prompt} onClick={() => void generateImage()}>
                              <MagicWand size={13} weight="bold" /> Generate image
                            </button>
                          ) : (
                            <span className="self-center text-[10px] text-slate-400">AI image generation is not configured — upload an image or use the prompt in your design tool.</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </section>
                </>
              )}
            </div>
          )}
        </div>

        {draft && draft.titles.length > 0 && (
          <div className="shrink-0 border-t border-slate-200 bg-slate-50 px-5 py-3">
            {confirmReplace ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="flex-1 text-xs text-amber-800">The editor already has content. Replace its title, body and SEO fields with this draft?</p>
                <button type="button" className="crm-btn-secondary h-8" onClick={() => setConfirmReplace(false)}>Cancel</button>
                <button type="button" className="crm-btn-primary h-8" onClick={apply}>Replace</button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-slate-500">{blocker ?? 'Inserts the draft into the editor. Save it as a draft or submit / publish from there.'}</p>
                <button type="button" className="crm-btn-primary" disabled={Boolean(blocker) || running} onClick={() => (editorHasContent ? setConfirmReplace(true) : apply())}>
                  <CheckCircle size={15} weight="bold" /> Insert into Blog Editor
                </button>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
};

export default BlogAutomationPanel;
