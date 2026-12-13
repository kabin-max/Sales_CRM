import React, { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarBlank, GridFour, ListBullets, MagnifyingGlass, MegaphoneSimple, Plus } from '@phosphor-icons/react';
import { useAuth } from '@/context/AuthContext';
import {
  SOCIAL_CONTENT_STATUSES,
  SOCIAL_CONTENT_STATUS_LABELS,
  SOCIAL_PLATFORMS,
  SOCIAL_PLATFORM_LABELS,
  type SocialContent,
} from '@/types/marketing';
import { toDmActor } from '@/lib/marketing/dmService';
import { ContentDetailDrawer, ContentFormModal, CreativePreview } from '@/components/marketing/ContentPanels';
import {
  ContentStatusBadge,
  ErrorBlock,
  formatDateTime,
  LoadingBlock,
  MemberChip,
  PlatformBadge,
  useDmWorkspace,
} from '@/components/marketing/dmUi';

export const SocialContentPage: React.FC = () => {
  const { profile } = useAuth();
  const ws = useDmWorkspace();
  const { data } = ws;
  const actor = useMemo(() => (profile ? toDmActor(profile) : null), [profile]);
  const [params, setParams] = useSearchParams();
  const openId = params.get('content');

  const [view, setView] = useState<'grid' | 'table'>('grid');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [platform, setPlatform] = useState('all');
  const [brand, setBrand] = useState('all');
  const [creator, setCreator] = useState('all');
  const [projectId, setProjectId] = useState('all');
  const [formOpen, setFormOpen] = useState(false);

  const setOpen = useCallback(
    (id: string | null) => {
      const next = new URLSearchParams(params);
      if (id) next.set('content', id);
      else next.delete('content');
      setParams(next, { replace: true });
    },
    [params, setParams]
  );

  const brands = useMemo(() => Array.from(new Set((data?.contents ?? []).map((c) => c.brand))).sort(), [data]);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.contents
      .filter((c) => {
        if (status === 'needs_review' && c.status !== 'internal_review') return false;
        if (status === 'mine' && c.creator_id !== actor?.id) return false;
        if (!['all', 'needs_review', 'mine'].includes(status) && c.status !== status) return false;
        if (platform !== 'all' && c.platform !== platform) return false;
        if (brand !== 'all' && c.brand !== brand) return false;
        if (creator !== 'all' && c.creator_id !== creator) return false;
        if (projectId !== 'all' && (projectId === 'none' ? Boolean(c.project_id) : c.project_id !== projectId)) return false;
        if (q && !`${c.title} ${c.caption} ${c.hashtags.join(' ')} ${c.brand}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => (a.planned_publish_at || '9999').localeCompare(b.planned_publish_at || '9999'));
  }, [data, search, status, platform, brand, creator, projectId, actor]);

  if (ws.loading) return <LoadingBlock />;
  if (ws.error || !data || !actor) return <ErrorBlock message={ws.error || 'Unavailable'} onRetry={ws.reload} />;

  const count = (s: SocialContent['status']) => data.contents.filter((c) => c.status === s).length;
  const kpis = [
    { key: 'all', label: 'All Content', value: data.contents.length },
    { key: 'internal_review', label: 'Awaiting Review', value: count('internal_review'), tone: 'text-amber-700' },
    { key: 'approved', label: 'Approved', value: count('approved'), tone: 'text-emerald-700' },
    { key: 'scheduled', label: 'Scheduled', value: count('scheduled'), tone: 'text-blue-700' },
    { key: 'published', label: 'Published', value: count('published'), tone: 'text-emerald-700' },
  ];
  const byPlatform = SOCIAL_PLATFORMS.map((p) => ({ p, n: data.contents.filter((c) => c.platform === p).length })).filter((x) => x.n > 0);

  return (
    <div className="crm-page">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">Social Media Content</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Plan, create, review and schedule posts across brands and platforms. Publishing is recorded manually.
          </p>
        </div>
        <button type="button" className="crm-btn-primary self-start sm:self-auto" onClick={() => setFormOpen(true)}>
          <Plus weight="bold" size={16} /> New Content
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        {kpis.map((k) => (
          <button key={k.key} type="button" onClick={() => setStatus(k.key)} className={`crm-kpi-card text-left ${status === k.key ? 'crm-kpi-card-active' : ''}`}>
            <span className="crm-kpi-label">{k.label}</span>
            <div className={`mt-2 crm-kpi-value ${k.tone ?? ''}`}>{k.value}</div>
          </button>
        ))}
      </div>

      {byPlatform.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {byPlatform.map(({ p, n }) => (
            <button
              key={p}
              type="button"
              onClick={() => setPlatform(platform === p ? 'all' : p)}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${platform === p ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
            >
              {SOCIAL_PLATFORM_LABELS[p]} · {n}
            </button>
          ))}
        </div>
      )}

      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <MagnifyingGlass size={14} weight="bold" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className="crm-input pl-8 w-52" placeholder="Search title, caption, #tag..." value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search content" />
            </div>
            <select className="crm-select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
              <option value="all">All statuses</option>
              <option value="mine">Created by me</option>
              {SOCIAL_CONTENT_STATUSES.map((s) => <option key={s} value={s}>{SOCIAL_CONTENT_STATUS_LABELS[s]}</option>)}
            </select>
            <select className="crm-select" value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="Filter by platform">
              <option value="all">All platforms</option>
              {SOCIAL_PLATFORMS.map((p) => <option key={p} value={p}>{SOCIAL_PLATFORM_LABELS[p]}</option>)}
            </select>
            <select className="crm-select" value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="Filter by brand">
              <option value="all">All brands</option>
              {brands.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
            <select className="crm-select" value={creator} onChange={(e) => setCreator(e.target.value)} aria-label="Filter by creator">
              <option value="all">All creators</option>
              {data.members.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
            </select>
            <select className="crm-select" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Filter by campaign">
              <option value="all">All campaigns</option>
              <option value="none">No campaign</option>
              {data.projects.map((p) => <option key={p.id} value={p.id}>{p.key} · {p.name}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-500 tabular-nums">{rows.length} items</span>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button type="button" aria-label="Grid view" onClick={() => setView('grid')} className={`rounded-md px-2 py-1.5 ${view === 'grid' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'}`}>
                <GridFour size={15} weight="bold" />
              </button>
              <button type="button" aria-label="Table view" onClick={() => setView('table')} className={`rounded-md px-2 py-1.5 ${view === 'table' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'}`}>
                <ListBullets size={15} weight="bold" />
              </button>
            </div>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="crm-empty">
            <MegaphoneSimple weight="duotone" size={36} className="text-slate-300 mb-2" />
            <p className="text-xs font-semibold text-slate-700">{data.contents.length === 0 ? 'No social content yet' : 'No content matches your filters'}</p>
            <p className="text-[11px] text-slate-500 mt-1">
              {data.contents.length === 0 ? 'Capture the first idea to start your content calendar.' : 'Try clearing your filters.'}
            </p>
          </div>
        ) : view === 'grid' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 p-3">
            {rows.map((c) => (
              <button key={c.id} type="button" onClick={() => setOpen(c.id)} className="rounded-xl border border-slate-200 bg-white p-2.5 text-left shadow-sm transition hover:border-blue-300 hover:shadow">
                <CreativePreview url={c.asset_url} name={c.asset_name} className="aspect-[4/3]" />
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  <ContentStatusBadge status={c.status} />
                  <PlatformBadge platform={c.platform} />
                </div>
                <p className="mt-1.5 text-xs font-semibold text-slate-900 line-clamp-2">{c.title}</p>
                <p className="text-[11px] text-slate-500 truncate">{c.brand}</p>
                {c.caption && <p className="mt-1 text-[11px] text-slate-600 line-clamp-2">{c.caption}</p>}
                <div className="mt-2 flex items-center justify-between gap-2">
                  <MemberChip member={c.creator_id ? ws.membersById.get(c.creator_id) : null} />
                  <span className="inline-flex items-center gap-1 text-[10px] text-slate-500 shrink-0">
                    <CalendarBlank size={11} />
                    {c.planned_publish_at ? formatDateTime(c.planned_publish_at) : 'No date'}
                  </span>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Content</th>
                  <th>Brand &amp; Platform</th>
                  <th>Creator</th>
                  <th>Reviewer</th>
                  <th>Status</th>
                  <th>Planned</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className="cursor-pointer" onClick={() => setOpen(c.id)}>
                    <td>
                      <div className="flex items-center gap-2.5">
                        <div className="h-10 w-12 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100">
                          {c.asset_url && /^data:image|\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(c.asset_name || c.asset_url) ? (
                            <img src={c.asset_url} alt="" className="h-full w-full object-cover" />
                          ) : null}
                        </div>
                        <span className="font-semibold text-slate-900">{c.title}</span>
                      </div>
                    </td>
                    <td>
                      <div className="text-xs text-slate-800">{c.brand}</div>
                      <PlatformBadge platform={c.platform} />
                    </td>
                    <td><MemberChip member={c.creator_id ? ws.membersById.get(c.creator_id) : null} /></td>
                    <td><MemberChip member={c.reviewer_id ? ws.membersById.get(c.reviewer_id) : null} fallback="Lead Marketer" /></td>
                    <td><ContentStatusBadge status={c.status} /></td>
                    <td className="text-xs text-slate-600">{formatDateTime(c.planned_publish_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ContentFormModal
        open={formOpen}
        data={data}
        actor={actor}
        onClose={() => setFormOpen(false)}
        onSubmit={async (input) => {
          const created = await ws.run<SocialContent>({ type: 'content.create', input }, 'Content created');
          if (created && typeof created === 'object') setOpen(created.id);
          return Boolean(created);
        }}
      />
      {openId && <ContentDetailDrawer contentId={openId} data={data} actor={actor} ws={ws} onClose={() => setOpen(null)} />}
    </div>
  );
};

export default SocialContentPage;
