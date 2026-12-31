import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from '@phosphor-icons/react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { FormAlertSlotContext } from '@/components/common/FormAlert';
import { dmService, DM_DATA_EVENT } from '@/lib/marketing/dmService';
import { usePageLoading, usePageState } from '@/lib/pageMemory';
import type { DmCommand } from '@/lib/marketing/dmDomain';
import {
  DM_PRIORITY_LABELS,
  DM_PROJECT_STATUS_LABELS,
  DM_TASK_STATUS_LABELS,
  PUBLISH_TARGET_STATUS_LABELS,
  SOCIAL_CONTENT_STATUS_LABELS,
  SOCIAL_PLATFORM_LABELS,
  type DmActivity,
  type DmMember,
  type DmPriority,
  type DmProjectStatus,
  type DmSnapshot,
  type DmTaskStatus,
  type PublishTargetStatus,
  type SocialContentStatus,
  type SocialPlatform,
} from '@/types/marketing';

// ---------------------------------------------------------------------------
// Data hook
// ---------------------------------------------------------------------------

export interface UseDmWorkspace {
  data: DmSnapshot | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  /** Executes a command, shows a toast on success/failure, refreshes data. Returns null on failure. */
  run: <T = unknown>(command: DmCommand, successMessage?: string) => Promise<T | null>;
  membersById: Map<string, DmMember>;
}

export function useDmWorkspace(): UseDmWorkspace {
  const { profile } = useAuth();
  const { showToast } = useToast();
  // One snapshot serves every marketing workspace page.
  const [data, setData] = usePageState<DmSnapshot | null>('dm-workspace', null);
  const [loading, setLoading] = usePageLoading('dm-workspace');
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  const reload = useCallback(async () => {
    try {
      setError(null);
      const snap = await dmService.getSnapshot(profile);
      if (mounted.current) setData(snap);
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : 'Failed to load workspace data');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [profile, setData, setLoading]);

  useEffect(() => {
    mounted.current = true;
    void reload();
    const onUpdate = () => void reload();
    window.addEventListener(DM_DATA_EVENT, onUpdate);
    return () => {
      mounted.current = false;
      window.removeEventListener(DM_DATA_EVENT, onUpdate);
    };
  }, [reload]);

  const run = useCallback(
    async <T,>(command: DmCommand, successMessage?: string): Promise<T | null> => {
      try {
        const result = await dmService.execute<T>(profile, command);
        if (successMessage) showToast(successMessage, 'success');
        return (result ?? (true as unknown)) as T;
      } catch (err) {
        showToast(friendlyError(err), 'error');
        return null;
      }
    },
    [profile, showToast]
  );

  const membersById = useMemo(() => new Map((data?.members ?? []).map((m) => [m.id, m])), [data]);

  return { data, loading, error, reload, run, membersById };
}

export function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || 'Something went wrong');
  return msg.replace(/^(FORBIDDEN|VALIDATION|NOT_FOUND|CONFLICT):\s*/, '');
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export const todayStr = (): string => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = value.length === 10 ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function timeAgo(value: string): string {
  const diff = Date.now() - new Date(value).getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(value);
}

/** Converts an ISO timestamp to a value for <input type="datetime-local">. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

const PRIORITY_CLASS: Record<DmPriority, string> = {
  low: 'crm-badge-neutral',
  medium: 'crm-badge-blue',
  high: 'crm-badge-amber',
  critical: 'crm-badge-rose',
};

export const PriorityBadge: React.FC<{ priority: DmPriority }> = ({ priority }) => (
  <span className={`crm-badge ${PRIORITY_CLASS[priority]}`} title={`Priority: ${DM_PRIORITY_LABELS[priority]}`}>
    <span
      aria-hidden="true"
      className={`h-1.5 w-1.5 rounded-full ${
        priority === 'critical' ? 'bg-rose-500' : priority === 'high' ? 'bg-amber-500' : priority === 'medium' ? 'bg-blue-500' : 'bg-slate-400'
      }`}
    />
    {DM_PRIORITY_LABELS[priority]}
  </span>
);

const TASK_STATUS_CLASS: Record<DmTaskStatus, string> = {
  backlog: 'crm-badge-neutral',
  todo: 'crm-badge-neutral',
  in_progress: 'crm-badge-blue',
  in_review: 'crm-badge-amber',
  changes_requested: 'crm-badge-rose',
  completed: 'crm-badge-emerald',
};

export const TaskStatusBadge: React.FC<{ status: DmTaskStatus }> = ({ status }) => (
  <span className={`crm-badge ${TASK_STATUS_CLASS[status]}`}>{DM_TASK_STATUS_LABELS[status]}</span>
);

const PROJECT_STATUS_CLASS: Record<DmProjectStatus, string> = {
  planning: 'crm-badge-neutral',
  active: 'crm-badge-blue',
  on_hold: 'crm-badge-amber',
  completed: 'crm-badge-emerald',
  cancelled: 'crm-badge-rose',
};

export const ProjectStatusBadge: React.FC<{ status: DmProjectStatus }> = ({ status }) => (
  <span className={`crm-badge ${PROJECT_STATUS_CLASS[status]}`}>{DM_PROJECT_STATUS_LABELS[status]}</span>
);

const CONTENT_STATUS_CLASS: Record<SocialContentStatus, string> = {
  idea: 'crm-badge-neutral',
  planned: 'crm-badge-neutral',
  content_creation: 'crm-badge-blue',
  internal_review: 'crm-badge-amber',
  changes_requested: 'crm-badge-rose',
  approved: 'crm-badge-emerald',
  rejected: 'crm-badge-rose',
  scheduled: 'crm-badge-blue',
  queued: 'crm-badge-blue',
  publishing: 'crm-badge-blue',
  published: 'crm-badge-emerald',
  partially_published: 'crm-badge-amber',
  failed: 'crm-badge-rose',
};

export const ContentStatusBadge: React.FC<{ status: SocialContentStatus }> = ({ status }) => (
  <span className={`crm-badge ${CONTENT_STATUS_CLASS[status]}`}>{SOCIAL_CONTENT_STATUS_LABELS[status]}</span>
);

const PLATFORM_DOT: Record<SocialPlatform, string> = {
  facebook: 'bg-blue-600',
  instagram: 'bg-pink-500',
  linkedin: 'bg-sky-700',
  x: 'bg-slate-900',
  tiktok: 'bg-teal-500',
  youtube: 'bg-red-600',
  other: 'bg-slate-400',
};

const TARGET_STATUS_CLASS: Record<PublishTargetStatus, string> = {
  scheduled: 'crm-badge-blue',
  queued: 'crm-badge-blue',
  publishing: 'crm-badge-blue',
  published: 'crm-badge-emerald',
  failed: 'crm-badge-rose',
  cancelled: 'crm-badge-neutral',
};

export const PublishTargetStatusBadge: React.FC<{ status: PublishTargetStatus }> = ({ status }) => (
  <span className={`crm-badge ${TARGET_STATUS_CLASS[status]}`}>{PUBLISH_TARGET_STATUS_LABELS[status]}</span>
);

export const PlatformBadge: React.FC<{ platform: SocialPlatform }> = ({ platform }) => (
  <span className="crm-badge crm-badge-neutral">
    <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${PLATFORM_DOT[platform]}`} />
    {SOCIAL_PLATFORM_LABELS[platform]}
  </span>
);

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?';
}

export const MemberAvatar: React.FC<{ member?: DmMember | null; size?: number; title?: string }> = ({
  member,
  size = 24,
  title,
}) => {
  const name = member?.full_name || 'Unassigned';
  const style = { width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.4)) };
  if (member?.avatar_url) {
    return <img src={member.avatar_url} alt={name} title={title ?? name} style={style} className="rounded-full object-cover shrink-0" />;
  }
  return (
    <span
      title={title ?? name}
      style={style}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${
        member ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-400 border border-dashed border-slate-300'
      }`}
    >
      {member ? initials(name) : '?'}
    </span>
  );
};

export const MemberChip: React.FC<{ member?: DmMember | null; fallback?: string }> = ({ member, fallback = 'Unassigned' }) => (
  <span className="inline-flex items-center gap-1.5 min-w-0">
    <MemberAvatar member={member} size={20} />
    <span className={`truncate text-xs ${member ? 'text-slate-800 font-medium' : 'text-slate-400'}`}>
      {member?.full_name || fallback}
    </span>
  </span>
);

export function roleLabel(member: DmMember): string {
  if (member.org_role === 'team_lead') return 'Lead Marketer';
  if (member.org_role === 'admin') return 'Admin';
  return member.job_title || 'Marketing Team';
}

// ---------------------------------------------------------------------------
// Progress, modal, activity
// ---------------------------------------------------------------------------

export const ProgressBar: React.FC<{ percent: number; tone?: 'blue' | 'emerald' }> = ({ percent, tone }) => {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  const color = tone === 'emerald' || value === 100 ? 'bg-emerald-500' : 'bg-blue-600';
  return (
    <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${color} transition-all`} style={{ width: `${value}%` }} />
    </div>
  );
};

export const DmModal: React.FC<{
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
  busy?: boolean;
}> = ({ open, title, onClose, children, footer, wide, busy }) => {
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
  return (
    <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`crm-modal ${wide ? 'max-w-2xl' : 'max-w-lg'} max-h-[92vh] flex flex-col`}>
        <div className="crm-modal-header">
          <h3 className="text-sm font-semibold text-slate-900 truncate">{title}</h3>
          <button type="button" onClick={onClose} disabled={busy} className="crm-icon-btn" aria-label="Close">
            <X weight="bold" size={15} />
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

export const ActivityFeed: React.FC<{
  activities: DmActivity[];
  membersById: Map<string, DmMember>;
  limit?: number;
  emptyText?: string;
}> = ({ activities, membersById, limit = 30, emptyText = 'No activity yet.' }) => {
  const items = activities.slice(0, limit);
  if (items.length === 0) return <p className="text-xs text-slate-400 py-4 text-center">{emptyText}</p>;
  return (
    <ol className="space-y-3">
      {items.map((a) => (
        <li key={a.id} className="flex gap-2.5 text-xs">
          <MemberAvatar member={membersById.get(a.actor_id) ?? null} size={22} title={a.actor_name} />
          <div className="min-w-0">
            <p className="text-slate-700 break-words">
              <span className="font-semibold text-slate-900">{a.actor_name}</span> {a.message}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5" title={new Date(a.created_at).toLocaleString()}>
              {timeAgo(a.created_at)}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
};

export const LoadingBlock: React.FC = () => (
  <div className="crm-page">
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-20 crm-skeleton" />
      ))}
    </div>
    <div className="h-72 crm-skeleton" />
  </div>
);

export const ErrorBlock: React.FC<{ message: string; onRetry: () => void }> = ({ message, onRetry }) => (
  <div className="crm-page">
    <div className="crm-card crm-empty">
      <p className="text-xs font-medium text-rose-600">{friendlyError(new Error(message))}</p>
      <button type="button" onClick={onRetry} className="crm-btn-secondary mt-3">
        Retry
      </button>
    </div>
  </div>
);
