import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, PencilSimple, Target, Users } from '@phosphor-icons/react';
import {
  currentPeriodStart,
  getAdminDepartmentConfig,
  isAdminDepartmentSlug,
  targetStatusBadgeClass,
  targetStatusLabel,
} from '../lib/adminDepartments';
import {
  formatMetricValue,
  loadAdminDepartmentDashboard,
  type AdminDepartmentDashboardData,
  type AdminDepartmentEmployeeRow,
  type AdminDepartmentTargetRow,
} from '../lib/adminDepartmentDashboardService';
import { AdminTargetModal, type AdminTargetModalMode } from '../components/admin/AdminTargetModal';
import type { TargetPeriodType } from '../types/crm';

export const AdminDepartmentDashboardPage: React.FC = () => {
  const { department } = useParams<{ department: string }>();
  const navigate = useNavigate();
  const config = getAdminDepartmentConfig(department || '');

  const [periodType, setPeriodType] = useState<TargetPeriodType>('month');
  const [periodStart, setPeriodStart] = useState(() => currentPeriodStart('month'));
  const [data, setData] = useState<AdminDepartmentDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [targetModalMode, setTargetModalMode] = useState<AdminTargetModalMode | null>(null);

  useEffect(() => {
    if (department && !isAdminDepartmentSlug(department)) {
      navigate('/admin', { replace: true });
    }
  }, [department, navigate]);

  const loadDashboard = useCallback(async () => {
    if (!config) return;
    try {
      setLoading(true);
      const result = await loadAdminDepartmentDashboard({
        slug: config.slug,
        periodType,
        periodStart,
      });
      setData(result);
    } finally {
      setLoading(false);
    }
  }, [config, periodType, periodStart]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    const onUpdate = () => void loadDashboard();
    window.addEventListener('crm-data-updated', onUpdate);
    return () => window.removeEventListener('crm-data-updated', onUpdate);
  }, [loadDashboard]);

  const employeeRows = useMemo(() => data?.employees ?? [], [data]);

  if (!config) {
    return null;
  }

  return (
    <div className="crm-page">
      <AdminTargetModal
        isOpen={Boolean(targetModalMode)}
        mode={targetModalMode}
        periodType={periodType}
        periodStart={periodStart}
        onClose={() => setTargetModalMode(null)}
        onSaved={() => void loadDashboard()}
      />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link to="/admin" className="hover:text-blue-600 hover:underline">
              Admin
            </Link>
            <span>/</span>
            <span>{config.name}</span>
          </div>
          <h2 className="font-display text-lg font-bold text-slate-900 mt-0.5">
            {config.name} Management Dashboard
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {config.description}
            {data?.teamLead
              ? ` ? Team Lead: ${data.teamLead.full_name || data.teamLead.email}`
              : ' ? No Team Lead assigned'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={periodType}
            onChange={(e) => {
              const next = e.target.value as TargetPeriodType;
              setPeriodType(next);
              setPeriodStart(currentPeriodStart(next));
            }}
            aria-label="Target period"
            className="crm-select h-8 text-xs"
          >
            <option value="month">This Month</option>
            <option value="quarter">This Quarter</option>
            <option value="year">This Year</option>
          </select>
          <input
            type="date"
            value={periodStart}
            onChange={(e) => setPeriodStart(e.target.value)}
            aria-label="Period start"
            className="crm-input h-8 text-xs tabular-nums"
          />
          <button
            type="button"
            onClick={() => setTargetModalMode({ type: 'department', departmentSlug: config.slug })}
            className="crm-btn-primary h-8"
          >
            <Target weight="bold" size={14} />
            <span>Set Department Target</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Active / Inactive</span>
          <div className="mt-2 text-sm font-semibold text-slate-900">
            <span className="text-emerald-700">{data?.activeCount ?? 0} active</span>
            <span className="text-slate-400"> · </span>
            <span className="text-rose-600">
              {(data?.members.length ?? 0) - (data?.activeCount ?? 0)} inactive
            </span>
          </div>
        </div>
        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Team Lead</span>
          <div className="mt-2 text-sm font-semibold text-slate-900 truncate">
            {data?.teamLead ? data.teamLead.full_name || data.teamLead.email : 'Unassigned'}
          </div>
        </div>
        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Period</span>
          <div className="mt-2 text-sm font-semibold text-slate-900">{data?.periodLabel}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {(data?.kpis ?? []).map((kpi) => (
          <Link key={kpi.key} to={kpi.to || config.adminDashboardPath} className="crm-kpi-card group">
            <span className="crm-kpi-label">{kpi.label}</span>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="crm-kpi-value">{kpi.value}</span>
              <ArrowRight
                aria-hidden="true"
                weight="bold"
                size={12}
                className="text-blue-600 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              />
            </div>
            {kpi.subtext && <div className="mt-1 text-xs text-slate-500">{kpi.subtext}</div>}
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 crm-card overflow-hidden">
          <div className="crm-section-header">
            <h3 className="crm-section-title">Department Targets</h3>
            <span className="text-xs text-slate-400">{data?.periodLabel}</span>
          </div>
          <div className="divide-y divide-slate-100">
            {(data?.targets ?? []).map((target: AdminDepartmentTargetRow) => (
              <div key={target.metric} className="p-4 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{target.label}</div>
                    <div className="text-[11px] text-slate-500">
                      Target {formatMetricValue({ key: target.metric, label: target.label, unit: target.unit }, target.targetValue)}
                      {' ? '}Actual {formatMetricValue({ key: target.metric, label: target.label, unit: target.unit }, target.actualValue)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`crm-badge ${targetStatusBadgeClass(target.status)}`}>
                      {targetStatusLabel(target.status)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setTargetModalMode({
                          type: 'department',
                          departmentSlug: config.slug,
                          metricKey: target.metric,
                        })
                      }
                      className="crm-btn-secondary h-7 px-2 text-xs"
                    >
                      <PencilSimple weight="bold" size={12} />
                      <span>{target.hasTarget ? 'Edit' : 'Set Target'}</span>
                    </button>
                  </div>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      target.status === 'achieved'
                        ? 'bg-emerald-600'
                        : target.status === 'at_risk'
                          ? 'bg-amber-500'
                          : target.status === 'behind'
                            ? 'bg-rose-500'
                            : 'bg-blue-600'
                    }`}
                    style={{ width: `${Math.min(100, target.progressPct)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>{target.progressPct}% achieved</span>
                  <span>{target.elapsedPct}% of period elapsed</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h3 className="crm-section-title">Status Breakdown</h3>
          </div>
          <div className="p-4 space-y-2.5">
            {(data?.statusBreakdown ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">No records in this period.</p>
            ) : (
              (data?.statusBreakdown ?? []).map((bucket) => {
                const total = (data?.statusBreakdown ?? []).reduce((sum, b) => sum + b.count, 0);
                const pct = total > 0 ? Math.round((bucket.count / total) * 100) : 0;
                return (
                  <div key={bucket.label}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="capitalize text-slate-600">{bucket.label}</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-800">
                        {bucket.count}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          bucket.tone === 'emerald'
                            ? 'bg-emerald-600'
                            : bucket.tone === 'rose'
                              ? 'bg-rose-500'
                              : bucket.tone === 'amber'
                                ? 'bg-amber-500'
                                : 'bg-blue-600'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      <div className="crm-card overflow-hidden">
        <div className="crm-section-header">
          <div className="flex items-center gap-2">
            <Users weight="duotone" size={17} className="text-blue-600" />
            <h3 className="crm-section-title">Team Performance & Targets</h3>
          </div>
          <span className="text-xs text-slate-400">
            {employeeRows.length} active members
          </span>
        </div>
        {loading ? (
          <div className="p-4 space-y-2.5">
            <div className="h-9 crm-skeleton" />
            <div className="h-9 crm-skeleton" />
            <div className="h-9 crm-skeleton" />
          </div>
        ) : employeeRows.length === 0 ? (
          <div className="crm-empty py-10">
            <p className="text-xs text-slate-500">
              No active members in this department yet.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Role</th>
                  {config.targetMetrics.slice(0, 3).map((metric) => (
                    <th key={metric.key} className="text-right">
                      {metric.label}
                    </th>
                  ))}
                  <th>Progress</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {employeeRows.map((row: AdminDepartmentEmployeeRow) => (
                  <tr key={row.profile.id}>
                    <td>
                      <div className="font-semibold text-slate-900">
                        {row.profile.full_name || row.profile.email}
                      </div>
                      <div className="text-[11px] text-slate-500">{row.profile.email}</div>
                    </td>
                    <td className="capitalize text-slate-500">
                      {row.profile.org_role === 'team_lead'
                        ? 'Team Lead'
                        : 'Employee'}
                    </td>
                    {config.targetMetrics.slice(0, 3).map((metric) => (
                      <td key={metric.key} className="text-right font-mono tabular-nums">
                        {formatMetricValue(metric, row.metricValues[metric.key] ?? 0)}
                        <div className="text-[10px] text-slate-400">
                          target {formatMetricValue(metric, row.targetValues[metric.key] ?? 0)}
                        </div>
                      </td>
                    ))}
                    <td>
                      <div className="w-28">
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <span
                            className={`crm-badge ${targetStatusBadgeClass(row.status)}`}
                          >
                            {targetStatusLabel(row.status)}
                          </span>
                          <span className="text-slate-400">
                            {row.progressPct === null ? '—' : `${row.progressPct}%`}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-blue-600"
                            style={{ width: `${Math.min(100, row.progressPct ?? 0)}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setTargetModalMode({
                            type: 'employee',
                            departmentSlug: config.slug,
                            profile: row.profile,
                          })
                        }
                        className="crm-btn-secondary h-7 px-2 text-xs"
                      >
                        <Target weight="bold" size={12} />
                        <span>Set Target</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h3 className="crm-section-title">Unassigned Queue</h3>
          </div>
          <div className="p-4 space-y-2">
            {Object.keys(data?.unassignedCounts ?? {}).length === 0 ? (
              <p className="text-xs text-slate-500">No unassigned records.</p>
            ) : (
              Object.entries(data?.unassignedCounts ?? {}).map(([key, count]) => (
                <div key={key} className="flex items-center justify-between text-xs">
                  <span className="capitalize text-slate-600">{key.replace(/_/g, ' ')}</span>
                  <span
                    className={`crm-badge ${count > 0 ? 'crm-badge-amber' : 'crm-badge-neutral'}`}
                  >
                    {count}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="crm-card overflow-hidden xl:col-span-2">
          <div className="crm-section-header">
            <h3 className="crm-section-title">Recent Activity</h3>
            <div className="flex items-center gap-2">
              {config.recordLinks.map((link) => (
                <Link key={link.path} to={link.path} className="crm-btn-secondary h-7 text-xs">
                  {link.label}
                </Link>
              ))}
            </div>
          </div>
          {loading ? (
            <div className="p-4 space-y-2.5">
              <div className="h-9 crm-skeleton" />
              <div className="h-9 crm-skeleton" />
            </div>
          ) : (data?.recentActivity ?? []).length === 0 ? (
            <div className="crm-empty py-10">
              <p className="text-xs text-slate-500">No recent activity for this period.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {(data?.recentActivity ?? []).map((item) => (
                <div key={item.id} className="p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">{item.meta}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] font-mono text-slate-400">{item.date}</span>
                    {item.to && (
                      <Link to={item.to} className="text-blue-600 hover:text-blue-700">
                        <ArrowRight weight="bold" size={13} />
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
