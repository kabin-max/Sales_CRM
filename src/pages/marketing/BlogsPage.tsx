import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  PlusCircle,
  MagnifyingGlass,
  PencilSimple,
  Eye,
  Trash,
  Image as ImageIcon,
  CalendarBlank,
  Globe,
  GraduationCap,
  Article,
} from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { isEmployeeProfile } from '../../lib/rbac';
import { ConfirmModal } from '../../components/common/ConfirmModal';
import { GoogleIndexing } from '../../components/marketing/GoogleIndexing';
import { publicPostPath, searchConsoleClient, type SearchConsoleStatus } from '../../lib/marketing/searchConsoleClient';
import type { CmsBlogPost } from '../../types/cms';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

const CATEGORIES = [
  'All',
  'Product Updates',
  'Industry Insights',
  'Case Studies',
  'Company News',
] as const;

export const BlogsPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const isEmployee = isEmployeeProfile(profile);

  const [posts, setPosts] = usePageState<CmsBlogPost[]>('blogs:posts', []);
  const [loading, setLoading] = usePageLoading('blogs:posts');
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<'all' | CmsBlogPost['status']>('all');
  const [deleteTarget, setDeleteTarget] = useState<CmsBlogPost | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [searchConsole, setSearchConsole] = useState<SearchConsoleStatus | null>(null);

  useEffect(() => {
    let active = true;
    searchConsoleClient.status().then(
      (s) => active && setSearchConsole(s),
      () => undefined // shown as "unavailable"; the blog list itself still works
    );
    return () => {
      active = false;
    };
  }, []);

  const fetchPosts = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await cmsService.listBlogs(profile);
      setPosts(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load blog posts';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    fetchPosts();
    const handleRefresh = () => fetchPosts();
    window.addEventListener('cms-data-updated', handleRefresh);
    return () => window.removeEventListener('cms-data-updated', handleRefresh);
  }, [fetchPosts]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      await cmsService.deleteBlog(deleteTarget.id, profile);
      setPosts((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      showToast('Post deleted successfully', 'success');
      setDeleteTarget(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error deleting post';
      showToast(msg, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const counts = useMemo(() => {
    return {
      total: posts.length,
      published: posts.filter((p) => p.status === 'published').length,
      // New submissions plus edits to live posts waiting for the Lead.
      review: posts.filter(
        (p) => p.status === 'awaiting_approval' || p.pending_revision?.state === 'awaiting_approval'
      ).length,
      draft: posts.filter((p) => p.status === 'draft').length,
    };
  }, [posts]);

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return posts.filter((post) => {
      const matchesSearch =
        !q ||
        post.title.toLowerCase().includes(q) ||
        (post.author_name || '').toLowerCase().includes(q);
      const matchesCategory = activeCategory === 'All' || post.category === activeCategory;
      const matchesStatus =
        statusFilter === 'all' ||
        post.status === statusFilter ||
        (statusFilter === 'awaiting_approval' && post.pending_revision?.state === 'awaiting_approval');
      return matchesSearch && matchesCategory && matchesStatus;
    });
  }, [posts, searchQuery, activeCategory, statusFilter]);

  const getStatusBadgeClass = (status: CmsBlogPost['status']) => {
    switch (status) {
      case 'published':
        return 'crm-badge-emerald';
      case 'awaiting_approval':
        return 'crm-badge-amber';
      default:
        return 'crm-badge-neutral';
    }
  };

  return (
    <div className="crm-page">
      {/* Header Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Manage articles, destination channels (Digo Solution &amp; Digo Academy), and SEO metadata.
        </p>
        <button
          type="button"
          onClick={() => navigate('/marketing/blogs/new')}
          className="crm-btn-primary self-start sm:self-auto"
        >
          <PlusCircle weight="bold" size={16} />
          <span>Create New Post</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {(
          [
            { key: 'all', label: 'Total Posts', value: counts.total, tone: '' },
            { key: 'published', label: 'Published', value: counts.published, tone: 'text-emerald-700' },
            { key: 'awaiting_approval', label: 'Awaiting Approval', value: counts.review, tone: 'text-amber-700' },
            { key: 'draft', label: 'Drafts', value: counts.draft, tone: 'text-slate-700' },
          ] as const
        ).map((kpi) => (
          <button
            key={kpi.key}
            type="button"
            onClick={() => setStatusFilter(kpi.key)}
            aria-pressed={statusFilter === kpi.key}
            className={`crm-kpi-card text-left ${statusFilter === kpi.key ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">{kpi.label}</span>
            <div className={`mt-2 crm-kpi-value ${kpi.tone}`}>{loading ? '—' : kpi.value}</div>
          </button>
        ))}
      </div>

      {/* Main Card */}
      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <MagnifyingGlass
                weight="bold"
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search posts or author..."
                className="crm-input pl-8 w-64"
              />
            </div>

            <select
              value={activeCategory}
              onChange={(e) => setActiveCategory(e.target.value)}
              className="crm-select"
              aria-label="Filter by category"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <span className="text-xs font-medium text-slate-500 tabular-nums">
            Showing {filteredPosts.length} {filteredPosts.length === 1 ? 'entry' : 'entries'}
          </span>
        </div>

        {error ? (
          <div className="crm-empty">
            <p className="text-xs font-medium text-rose-600">{error}</p>
            <button type="button" onClick={fetchPosts} className="crm-btn-secondary mt-3">
              Retry
            </button>
          </div>
        ) : loading ? (
          <div className="p-4 space-y-2.5">
            <div className="h-12 crm-skeleton" />
            <div className="h-12 crm-skeleton" />
            <div className="h-12 crm-skeleton" />
          </div>
        ) : filteredPosts.length === 0 ? (
          <div className="crm-empty">
            <Article weight="duotone" size={36} className="text-slate-300 mb-2" />
            <p className="text-xs font-semibold text-slate-700">No blog posts match your criteria</p>
            <p className="text-[11px] text-slate-500 mt-1">
              Try clearing your filters or create a new article.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Article</th>
                  <th>Author &amp; Category</th>
                  <th>Status &amp; Destinations</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredPosts.map((post) => {
                  const publicPath = publicPostPath(post);
                  return (
                  <tr key={post.id}>
                    <td>
                      <div className="flex items-center gap-3">
                        <div className="h-11 w-14 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 flex items-center justify-center">
                          {post.featured_image_url ? (
                            <img
                              src={post.featured_image_url}
                              alt={post.title}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <ImageIcon size={18} className="text-slate-400" />
                          )}
                        </div>
                        <div className="min-w-48">
                          <button
                            type="button"
                            onClick={() => navigate(`/marketing/blogs/${post.id}`)}
                            className="text-left font-semibold text-slate-900 hover:text-blue-600 transition-colors line-clamp-2"
                          >
                            {post.title}
                          </button>
                          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                            <CalendarBlank size={12} />
                            <span>
                              {new Date(post.created_at).toLocaleDateString(undefined, {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              })}
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>

                    <td>
                      <div className="text-xs font-medium text-slate-800">
                        {post.author_name || 'Marketing'}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{post.category}</div>
                    </td>

                    <td>
                      <div className="flex flex-col items-start gap-1">
                        <span className="flex flex-wrap items-center gap-1">
                          <span className={`crm-badge capitalize ${getStatusBadgeClass(post.status)}`}>
                            {post.status.replace('_', ' ')}
                          </span>
                          {post.pending_revision?.state === 'awaiting_approval' && (
                            <span className="crm-badge crm-badge-amber">Changes pending approval</span>
                          )}
                          {post.pending_revision?.state === 'changes_requested' && (
                            <span className="crm-badge crm-badge-rose">Changes requested</span>
                          )}
                          {post.pending_revision?.state === 'draft' && (
                            <span className="crm-badge crm-badge-neutral">Unsubmitted changes</span>
                          )}
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {post.show_on_solution !== false && (
                            <span className="crm-badge crm-badge-blue">
                              <Globe size={11} />
                              Solution
                            </span>
                          )}
                          {post.show_on_academy && (
                            <span className="crm-badge crm-badge-amber">
                              <GraduationCap size={11} />
                              Academy
                            </span>
                          )}
                        </div>
                        {publicPath && (
                          <GoogleIndexing key={publicPath} title={post.title} path={publicPath} connection={searchConsole} />
                        )}
                      </div>
                    </td>

                    <td className="text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        {(() => {
                          // Employees can edit only their own posts (including live ones); others open read-only.
                          const ownPost =
                            (post.author_id && post.author_id === profile?.id) ||
                            (post.author_email &&
                              profile?.email &&
                              post.author_email.toLowerCase() === profile.email.toLowerCase());
                          const viewOnly = isEmployee && !ownPost;
                          return (
                            <button
                              type="button"
                              onClick={() => navigate(`/marketing/blogs/${post.id}`)}
                              title={viewOnly ? 'View Post' : 'Edit Post'}
                              aria-label={`${viewOnly ? 'View' : 'Edit'} ${post.title}`}
                              className="crm-icon-btn"
                            >
                              {viewOnly ? <Eye weight="bold" size={16} /> : <PencilSimple weight="bold" size={16} />}
                            </button>
                          );
                        })()}
                        {!isEmployee && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(post)}
                            title="Delete Post"
                            aria-label={`Delete ${post.title}`}
                            className="crm-icon-btn hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash weight="bold" size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Remove Blog Post"
        message={`Are you sure you want to remove "${deleteTarget?.title ?? ''}"? This action cannot be undone.`}
        confirmLabel="Delete Post"
        busy={deleting}
      />
    </div>
  );
};
