import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowClockwise,
  ArrowSquareOut,
  CalendarPlus,
  ImageSquare,
  PaperPlaneRight,
  PlugsConnected,
  ThumbsUp,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react';
import {
  SOCIAL_PLATFORM_LABELS,
  type DmActor,
  type PublishIntegrationStatus,
  type SocialContent,
  type SocialPlatform,
  type SocialPublishTarget,
} from '@/types/marketing';
import { isDmLead } from '@/lib/marketing/dmDomain';
import { automatedTargetsFor } from '../../../supabase/functions/_shared/marketing/socialPublishing.ts';
import { socialPublishClient, NOT_CONFIGURED_STATUS } from '@/lib/marketing/socialPublishClient';
import { useToast } from '@/context/ToastContext';
import { DmModal, formatDateTime, friendlyError, PublishTargetStatusBadge, timeAgo, toLocalInput } from './dmUi';

// ---------------------------------------------------------------------------
// Integration status
// ---------------------------------------------------------------------------

let cachedStatus: PublishIntegrationStatus | null = null;

export function usePublishIntegration(): { status: PublishIntegrationStatus; loading: boolean; reload: () => void } {
  const [status, setStatus] = useState<PublishIntegrationStatus>(cachedStatus ?? NOT_CONFIGURED_STATUS);
  const [loading, setLoading] = useState(!cachedStatus);
  const load = useCallback(() => {
    setLoading(true);
    socialPublishClient
      .status()
      .then((s) => {
        cachedStatus = s;
        setStatus(s);
      })
      .catch(() => setStatus(NOT_CONFIGURED_STATUS))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  return { status, loading, reload: load };
}

export const IntegrationBanner: React.FC<{ status: PublishIntegrationStatus; loading: boolean }> = ({ status, loading }) => {
  if (loading) return null;
  if (status.configured) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
        <PlugsConnected size={15} weight="bold" />
        <span>
          <strong>Publishing integration connected.</strong> Approved posts for HulakZen, Digo Solution and Digo Academy can be
          published to Facebook and LinkedIn through the automation{status.scheduler ? ', and scheduled posts go out automatically' : ''}.
        </span>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="status">
      <WarningCircle size={15} weight="bold" className="mt-0.5 shrink-0" />
      <div>
        <p className="font-semibold">Publishing Integration Not Configured</p>
        <p className="mt-0.5 text-amber-800">
          Posts can be created, reviewed, approved and planned. Nothing is posted to Facebook or LinkedIn until an administrator
          connects the n8n publishing automation on the server
          {status.missing.length ? ` (missing: ${status.missing.join(', ')})` : ''}. Posts published by hand can still be recorded.
        </p>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Post preview
// ---------------------------------------------------------------------------

const isImageUrl = (url: string | null, name?: string | null) =>
  Boolean(url) && (/^data:image\//i.test(url!) || /\.(png|jpe?g|gif|webp|svg|avif)(\?|$)/i.test(name || url!));

export const PostPreview: React.FC<{
  brand: string;
  platform: SocialPlatform;
  caption: string;
  hashtags: string[];
  assetUrl: string | null;
  assetName?: string | null;
}> = ({ brand, platform, caption, hashtags, assetUrl, assetName }) => {
  const initials = (brand || '?')
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const isLinkedIn = platform === 'linkedin';
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-white text-left shadow-sm" aria-label={`${SOCIAL_PLATFORM_LABELS[platform]} preview for ${brand}`}>
      <div className="flex items-center gap-2 px-3 py-2">
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white ${isLinkedIn ? 'bg-sky-700' : 'bg-blue-600'}`}>
          {initials}
        </span>
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-slate-900">{brand || 'Brand'}</p>
          <p className="text-[10px] text-slate-500">{isLinkedIn ? 'Company page · now' : 'Just now · Public'}</p>
        </div>
        <span className="ml-auto text-[10px] font-semibold text-slate-400">{SOCIAL_PLATFORM_LABELS[platform]}</span>
      </div>
      <div className="px-3 pb-2 text-xs text-slate-800">
        {caption ? <p className="whitespace-pre-wrap break-words line-clamp-6">{caption}</p> : <p className="italic text-slate-400">No caption yet</p>}
        {hashtags.length > 0 && <p className="mt-1 break-words text-blue-700">{hashtags.join(' ')}</p>}
      </div>
      {assetUrl && isImageUrl(assetUrl, assetName) ? (
        <img src={assetUrl} alt={assetName || 'Poster'} className="max-h-64 w-full border-t border-slate-100 bg-slate-50 object-contain" />
      ) : (
        <div className="flex h-20 items-center justify-center gap-1.5 border-t border-slate-100 bg-slate-50 text-[11px] text-slate-400">
          <ImageSquare size={16} /> {assetUrl ? 'Attachment (not an image)' : 'No poster'}
        </div>
      )}
      <div className="flex items-center gap-4 border-t border-slate-100 px-3 py-1.5 text-[10px] text-slate-400">
        <span className="inline-flex items-center gap-1"><ThumbsUp size={11} /> {isLinkedIn ? 'Like' : 'Like'}</span>
        <span>Comment</span>
        <span>{isLinkedIn ? 'Repost' : 'Share'}</span>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Publishing panel (detail drawer)
// ---------------------------------------------------------------------------

const PLATFORM_NAME: Record<string, string> = { facebook: 'Facebook', linkedin: 'LinkedIn' };

export const PublishTargetsTable: React.FC<{ targets: SocialPublishTarget[]; showContent?: (contentId: string) => React.ReactNode }> = ({ targets, showContent }) => (
  <div className="overflow-x-auto">
    <table className="crm-table">
      <thead>
        <tr>
          {showContent && <th>Content</th>}
          <th>Brand</th>
          <th>Platform</th>
          <th>Status</th>
          <th>Result</th>
          <th>Attempts</th>
          <th>Last attempt</th>
        </tr>
      </thead>
      <tbody>
        {targets.map((t) => (
          <tr key={t.id}>
            {showContent && <td>{showContent(t.content_id)}</td>}
            <td className="text-xs text-slate-800">{t.brand}</td>
            <td className="text-xs text-slate-700">{PLATFORM_NAME[t.platform] ?? t.platform}</td>
            <td><PublishTargetStatusBadge status={t.status} /></td>
            <td className="max-w-[16rem] text-xs">
              {t.status === 'published' ? (
                t.external_url ? (
                  <a href={t.external_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-700 hover:underline">
                    View post <ArrowSquareOut size={11} />
                  </a>
                ) : (
                  <span className="font-mono text-[11px] text-slate-600 break-all">ID {t.external_post_id}</span>
                )
              ) : t.error_message ? (
                <span className="text-rose-700 break-words">{t.error_message}</span>
              ) : t.status === 'scheduled' && t.scheduled_for ? (
                <span className="text-slate-600">{formatDateTime(t.scheduled_for)}</span>
              ) : (
                <span className="text-slate-400">—</span>
              )}
              {t.status === 'published' && t.published_at && <div className="text-[10px] text-slate-500">{formatDateTime(t.published_at)}</div>}
            </td>
            <td className="text-xs tabular-nums text-slate-700">{t.attempts}</td>
            <td className="text-xs text-slate-600">{t.last_attempt_at ? timeAgo(t.last_attempt_at) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export const PublishingPanel: React.FC<{
  content: SocialContent;
  targets: SocialPublishTarget[];
  actor: DmActor;
  integration: PublishIntegrationStatus;
}> = ({ content, targets, actor, integration }) => {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [when, setWhen] = useState('');

  const pairs = useMemo(() => automatedTargetsFor(content), [content]);
  const canPublish = isDmLead(actor) || (Boolean(content.reviewer_id) && content.reviewer_id === actor.id);
  const approved = Boolean(content.approved_at) && ['approved', 'scheduled', 'failed', 'partially_published', 'published'].includes(content.status);
  const inFlight = content.status === 'queued' || content.status === 'publishing';
  const failed = targets.filter((t) => t.status === 'failed');
  const waiting = targets.filter((t) => t.status === 'scheduled' && t.scheduled_for);
  const pending = pairs.filter((p) => !targets.some((t) => t.brand === p.brand && t.platform === p.platform && (t.status === 'published' || t.status === 'queued' || t.status === 'publishing')));

  const act = async (fn: () => Promise<{ skipped?: string[] }>, ok: string) => {
    setBusy(true);
    try {
      const r = await fn();
      showToast(r.skipped?.length ? `${ok} (skipped: ${r.skipped.join('; ')})` : ok, 'success');
      return true;
    } catch (err) {
      showToast(friendlyError(err), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="crm-label mb-0">Publishing</span>
        {!integration.configured && <span className="crm-badge crm-badge-amber">Integration not configured</span>}
      </div>

      {pairs.length === 0 ? (
        <p className="text-[11px] text-slate-500">
          Automatic publishing covers HulakZen, Digo Solution and Digo Academy on Facebook and LinkedIn. This post targets none of
          them, so it is published by hand.
        </p>
      ) : (
        <p className="text-[11px] text-slate-500">
          Targets: {pairs.map((p) => `${p.brand} · ${PLATFORM_NAME[p.platform]}`).join(', ')}. Each is tracked separately and is
          marked Published only when the platform returns a post id.
        </p>
      )}

      {targets.length > 0 && <PublishTargetsTable targets={targets} />}

      {canPublish && pairs.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {!approved && <p className="text-[11px] text-slate-500">Approve the post before publishing it.</p>}
          {approved && !inFlight && pending.length > 0 && (
            <>
              <button
                type="button"
                className="crm-btn-primary h-8"
                disabled={busy || !integration.configured}
                title={integration.configured ? undefined : 'Publishing Integration Not Configured'}
                onClick={() => void act(() => socialPublishClient.publishNow(content.id), 'Sent to the publishing automation')}
              >
                <PaperPlaneRight size={14} weight="bold" /> Publish now
              </button>
              <button
                type="button"
                className="crm-btn-secondary h-8"
                disabled={busy || !integration.configured}
                title={integration.configured ? undefined : 'Publishing Integration Not Configured'}
                onClick={() => {
                  setWhen(toLocalInput(content.planned_publish_at) || '');
                  setScheduleOpen(true);
                }}
              >
                <CalendarPlus size={14} weight="bold" /> Schedule publishing
              </button>
            </>
          )}
          {failed.length > 0 && !inFlight && (
            <button
              type="button"
              className="crm-btn-secondary h-8"
              disabled={busy || !integration.configured}
              onClick={() => void act(() => socialPublishClient.retry(content.id), 'Retry sent')}
            >
              <ArrowClockwise size={14} weight="bold" /> Retry failed ({failed.length})
            </button>
          )}
          {waiting.length > 0 && (
            <button
              type="button"
              className="crm-btn-secondary h-8 border-rose-200 text-rose-700 hover:bg-rose-50"
              disabled={busy}
              onClick={() => void act(() => socialPublishClient.cancelSchedule(content.id), 'Scheduled publishing cancelled')}
            >
              <XCircle size={14} weight="bold" /> Cancel schedule
            </button>
          )}
        </div>
      )}
      {inFlight && <p className="text-[11px] text-blue-700">The automation is publishing this post. Results appear here when it reports back.</p>}

      <DmModal
        open={scheduleOpen}
        title="Schedule publishing"
        busy={busy}
        onClose={() => setScheduleOpen(false)}
        footer={
          <>
            <button type="button" className="crm-btn-secondary" onClick={() => setScheduleOpen(false)} disabled={busy}>Cancel</button>
            <button
              type="button"
              className="crm-btn-primary"
              disabled={busy || !when}
              onClick={async () => {
                const ok = await act(() => socialPublishClient.schedule(content.id, new Date(when).toISOString()), 'Publishing scheduled');
                if (ok) setScheduleOpen(false);
              }}
            >
              Schedule
            </button>
          </>
        }
      >
        <div className="space-y-2 text-xs">
          <label className="crm-label" htmlFor="sp-when">Publish at</label>
          <input id="sp-when" type="datetime-local" className="crm-input w-full" value={when} onChange={(e) => setWhen(e.target.value)} />
          <p className="text-slate-500">
            At this time the CRM sends the post to the automation for {pending.map((p) => `${p.brand} · ${PLATFORM_NAME[p.platform]}`).join(', ')}.
          </p>
        </div>
      </DmModal>
    </div>
  );
};
