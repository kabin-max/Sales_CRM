import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  FilePdf,
  Trash,
  MagnifyingGlass,
  Users,
} from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  hasPermission,
  isAdminProfile,
  isEmployeeProfile,
  isTeamLeadProfile,
  normalizeDepartmentCode,
  PERMISSIONS,
  resolvePermissions,
} from '../../lib/rbac';
import { ConfirmModal } from '../../components/common/ConfirmModal';
import type { Profile } from '../../types/crm';
import type { CmsApplicationStage, CmsCareerApplication } from '../../types/cms';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

const STAGES: readonly CmsApplicationStage[] = [
  'New',
  'Shortlisted',
  'Interview',
  'Offered',
  'Rejected',
];

export const JobApplicationsPage: React.FC = () => {
  const { careerId } = useParams<{ careerId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [applications, setApplications] = usePageState<CmsCareerApplication[]>(`applications:applications:${careerId ?? ''}`, []);
  const [teamMembers, setTeamMembers] = usePageState<Profile[]>(`applications:teamMembers:${careerId ?? ''}`, []);
  const [careerTitle, setCareerTitle] = usePageState<string | null>(`applications:careerTitle:${careerId ?? ''}`, null);
  const [loading, setLoading] = usePageLoading(`applications:applications:${careerId ?? ''}`);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<CmsCareerApplication | null>(null);
  const [deleting, setDeleting] = useState(false);

  const isEmployee = isEmployeeProfile(profile);
  const canAssignApps = useMemo(
    () =>
      !isEmployee &&
      (isAdminProfile(profile) ||
        (isTeamLeadProfile(profile) && normalizeDepartmentCode(profile?.role) === 'hr')),
    [profile, isEmployee]
  );

  const canManageCareers = useMemo(() => {
    const granted = resolvePermissions(profile);
    return (
      normalizeDepartmentCode(profile?.role) === 'admin' ||
      hasPermission(granted, PERMISSIONS.CAREER_MANAGE)
    );
  }, [profile]);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [apps, career, profiles] = await Promise.all([
        cmsService.listCareerApplications(careerId, profile),
        careerId ? cmsService.getCareer(careerId) : Promise.resolve(null),
        crmStore.getProfiles().catch(() => []),
      ]);
      setApplications(apps);
      setCareerTitle(career?.title || null);
      setTeamMembers(profiles.filter((p) => p.status === 'active'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error loading applications';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [careerId, profile, showToast, setApplications, setCareerTitle, setTeamMembers, setLoading]);

  useEffect(() => {
    fetchData();
    const handleRefresh = () => fetchData();
    window.addEventListener('cms-data-updated', handleRefresh);
    return () => window.removeEventListener('cms-data-updated', handleRefresh);
  }, [fetchData]);

  const handleStageChange = async (appId: string, stage: CmsApplicationStage) => {
    try {
      await cmsService.updateCareerApplicationStage(appId, stage, profile);
      setApplications((prev) => prev.map((a) => (a.id === appId ? { ...a, status: stage } : a)));
      showToast(`Candidate stage updated to ${stage}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update stage';
      showToast(msg, 'error');
    }
  };

  const handleAssignApp = async (appId: string, assigneeId: string) => {
    const member = teamMembers.find((m) => m.id === assigneeId) || null;
    try {
      await cmsService.assignCareerApplication(
        appId,
        {
          assignedTo: member?.id || null,
          assignedName: member?.fullName || member?.full_name || null,
          assignedEmail: member?.email || null,
        },
        profile
      );
      setApplications((prev) =>
        prev.map((a) =>
          a.id === appId
            ? {
                ...a,
                assigned_to: member?.id ?? null,
                assigned_name: member ? member.fullName || member.full_name || null : null,
                assigned_email: member?.email ?? null,
              }
            : a
        )
      );
      showToast(member ? `Assigned to ${member.fullName || member.full_name}` : 'Unassigned', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to assign application';
      showToast(msg, 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      await cmsService.deleteCareerApplication(deleteTarget.id, profile);
      setApplications((prev) => prev.filter((a) => a.id !== deleteTarget.id));
      showToast('Application deleted', 'success');
      setDeleteTarget(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error deleting application';
      showToast(msg, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return applications;
    return applications.filter(
      (a) =>
        a.full_name.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        (a.careers?.title || '').toLowerCase().includes(q)
    );
  }, [applications, searchQuery]);

  return (
    <div className="crm-page">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          {careerTitle && (
            <h2 className="font-display text-lg font-bold text-slate-900">
              Applications: {careerTitle}
            </h2>
          )}
          <p className={`text-xs text-slate-500 ${careerTitle ? 'mt-0.5' : ''}`}>
            Review candidate CVs, advance hiring stages, and manage role applicants.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {careerId && (
            <button
              type="button"
              onClick={() => navigate('/hr/applications')}
              className="crm-btn-secondary"
            >
              Show All Applications
            </button>
          )}
          {canManageCareers && (
            <button
              type="button"
              onClick={() => navigate('/marketing/careers')}
              className="crm-btn-secondary"
            >
              <ArrowLeft weight="bold" size={14} />
              <span>Careers</span>
            </button>
          )}
        </div>
      </div>

      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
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
              placeholder="Search candidate, email, or role..."
              className="crm-input pl-8 w-72"
            />
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {filteredApps.length} {filteredApps.length === 1 ? 'candidate' : 'candidates'}
          </span>
        </div>

        {error ? (
          <div className="crm-empty">
            <p className="text-xs font-medium text-rose-600">{error}</p>
            <button type="button" onClick={fetchData} className="crm-btn-secondary mt-3">
              Retry
            </button>
          </div>
        ) : loading ? (
          <div className="p-4 space-y-2.5">
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
          </div>
        ) : filteredApps.length === 0 ? (
          <div className="crm-empty">
            <Users weight="duotone" size={36} className="text-slate-300 mb-2" />
            <p className="text-xs font-semibold text-slate-700">No applications found</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Candidate</th>
                  <th>Applied For</th>
                  <th>Stage</th>
                  <th>Assigned To</th>
                  <th>Applied Date</th>
                  <th className="text-right">CV</th>
                  {!isEmployee && <th className="text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filteredApps.map((app) => (
                  <tr key={app.id}>
                    <td>
                      <div className="font-semibold text-slate-900">{app.full_name}</div>
                      <div className="text-[11px] text-slate-500">{app.email}</div>
                    </td>
                    <td>{app.careers?.title || 'Unknown Role'}</td>
                    <td>
                      <select
                        value={app.status || 'New'}
                        onChange={(e) =>
                          handleStageChange(app.id, e.target.value as CmsApplicationStage)
                        }
                        aria-label={`Stage for ${app.full_name}`}
                        className="crm-select h-7 text-[11px]"
                      >
                        {STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      {canAssignApps ? (
                        <select
                          value={app.assigned_to || ''}
                          onChange={(e) => void handleAssignApp(app.id, e.target.value)}
                          aria-label={`Assign ${app.full_name}`}
                          className="crm-select h-7 text-[11px]"
                        >
                          <option value="">Unassigned</option>
                          {teamMembers.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.fullName || m.full_name || m.email}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-xs text-slate-600">
                          {app.assigned_name || app.assigned_email || 'Unassigned'}
                        </span>
                      )}
                    </td>
                    <td className="font-mono text-[11px] tabular-nums text-slate-500">
                      {new Date(app.created_at).toLocaleDateString()}
                    </td>
                    <td className="text-right">
                      {app.cv_url ? (
                        <a
                          href={app.cv_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="crm-btn-secondary h-7 px-2.5 text-[11px]"
                        >
                          <FilePdf weight="bold" size={13} className="text-blue-600" />
                          <span>View CV</span>
                        </a>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                    {!isEmployee && (
                      <td className="text-right">
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(app)}
                          title="Delete Application"
                          aria-label={`Delete application from ${app.full_name}`}
                          className="crm-icon-btn hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash weight="bold" size={16} />
                        </button>
                      </td>
                    )}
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
        title="Delete Application"
        message={`Are you sure you want to delete the application from "${deleteTarget?.full_name ?? ''}"?`}
        confirmLabel="Delete Application"
        busy={deleting}
      />
    </div>
  );
};
