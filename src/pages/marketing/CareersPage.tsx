import { hrApplicationsPath } from '@/lib/hrms/availability';
import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  MagnifyingGlass,
  PencilSimple,
  Trash,
  Users,
  Briefcase,
} from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  hasPermission,
  isEmployeeProfile,
  normalizeDepartmentCode,
  PERMISSIONS,
  resolvePermissions,
} from '../../lib/rbac';
import { ConfirmModal } from '../../components/common/ConfirmModal';
import type { CmsCareer } from '../../types/cms';

export const CareersPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [careers, setCareers] = useState<CmsCareer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeType, setActiveType] = useState('All Types');
  const [deleteTarget, setDeleteTarget] = useState<CmsCareer | null>(null);
  const [deleting, setDeleting] = useState(false);
  const isEmployee = isEmployeeProfile(profile);

  const canViewApplications = useMemo(() => {
    const granted = resolvePermissions(profile);
    return (
      normalizeDepartmentCode(profile?.role) === 'admin' ||
      hasPermission(granted, PERMISSIONS.JOB_APPLICATION_MANAGE)
    );
  }, [profile]);

  const fetchCareers = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await cmsService.listCareers();
      setCareers(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error loading careers';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchCareers();
    const handleRefresh = () => fetchCareers();
    window.addEventListener('cms-data-updated', handleRefresh);
    return () => window.removeEventListener('cms-data-updated', handleRefresh);
  }, [fetchCareers]);

  const handleToggleActive = async (career: CmsCareer) => {
    try {
      const next = !career.is_active;
      await cmsService.toggleCareerActive(career.id, next);
      setCareers((prev) => prev.map((c) => (c.id === career.id ? { ...c, is_active: next } : c)));
      showToast(`${career.title} marked ${next ? 'Active' : 'Inactive'}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update status';
      showToast(msg, 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      await cmsService.deleteCareer(deleteTarget.id);
      setCareers((prev) => prev.filter((c) => c.id !== deleteTarget.id));
      showToast('Career opening deleted', 'success');
      setDeleteTarget(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error deleting career';
      showToast(msg, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const filteredCareers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return careers.filter((c) => {
      const matchesSearch = !q || c.title.toLowerCase().includes(q);
      const matchesType = activeType === 'All Types' || c.type === activeType;
      return matchesSearch && matchesType;
    });
  }, [careers, searchQuery, activeType]);

  const activeCount = careers.filter((c) => c.is_active).length;

  return (
    <div className="crm-page">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">Career Manager</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage open job postings and hiring opportunities at Digo Solution.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/marketing/careers/new')}
          className="crm-btn-primary self-start sm:self-auto"
        >
          <Plus weight="bold" size={15} />
          <span>Add New Career</span>
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Total Openings</span>
          <div className="mt-2 crm-kpi-value">{loading ? '—' : careers.length}</div>
        </div>
        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Active Postings</span>
          <div className="mt-2 crm-kpi-value text-emerald-700">{loading ? '—' : activeCount}</div>
        </div>
      </div>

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
                placeholder="Search openings..."
                className="crm-input pl-8 w-64"
              />
            </div>

            <select
              value={activeType}
              onChange={(e) => setActiveType(e.target.value)}
              className="crm-select"
              aria-label="Filter by job type"
            >
              <option>All Types</option>
              <option>Full-time</option>
              <option>Part-time</option>
              <option>Contract</option>
              <option>Internship</option>
            </select>
          </div>

          <span className="text-xs font-medium text-slate-500 tabular-nums">
            Showing {filteredCareers.length} {filteredCareers.length === 1 ? 'opening' : 'openings'}
          </span>
        </div>

        {error ? (
          <div className="crm-empty">
            <p className="text-xs font-medium text-rose-600">{error}</p>
            <button type="button" onClick={fetchCareers} className="crm-btn-secondary mt-3">
              Retry
            </button>
          </div>
        ) : loading ? (
          <div className="p-4 space-y-2.5">
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
          </div>
        ) : filteredCareers.length === 0 ? (
          <div className="crm-empty">
            <Briefcase weight="duotone" size={36} className="text-slate-300 mb-2" />
            <p className="text-xs font-semibold text-slate-700">No job openings match your criteria</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Job Title</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredCareers.map((career) => (
                  <tr key={career.id}>
                    <td>
                      <button
                        type="button"
                        onClick={() => navigate(`/marketing/careers/${career.id}`)}
                        className="font-semibold text-slate-900 hover:text-blue-600 text-left"
                      >
                        {career.title}
                      </button>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {career.location || 'Kathmandu'} ·{' '}
                        <span className="font-mono">ID: {career.id.slice(0, 8)}</span>
                      </div>
                    </td>
                    <td>
                      <span className="crm-badge crm-badge-neutral">{career.type}</span>
                    </td>
                    <td>
                      <button
                        type="button"
                        onClick={() => handleToggleActive(career)}
                        title="Toggle active status"
                        className={`crm-badge ${
                          career.is_active ? 'crm-badge-emerald' : 'crm-badge-amber'
                        }`}
                      >
                        {career.is_active ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        {canViewApplications && (
                          <button
                            type="button"
                            onClick={() => navigate(hrApplicationsPath(career.id))}
                            title="View Applications"
                            aria-label={`View applications for ${career.title}`}
                            className="crm-icon-btn"
                          >
                            <Users weight="bold" size={16} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => navigate(`/marketing/careers/${career.id}`)}
                          title="Edit"
                          aria-label={`Edit ${career.title}`}
                          className="crm-icon-btn"
                        >
                          <PencilSimple weight="bold" size={16} />
                        </button>
                        {!isEmployee && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(career)}
                            title="Delete"
                            aria-label={`Delete ${career.title}`}
                            className="crm-icon-btn hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash weight="bold" size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Career Opening"
        message={`This will permanently remove "${deleteTarget?.title ?? ''}" from the website.`}
        confirmLabel="Delete Opening"
        busy={deleting}
      />
    </div>
  );
};
