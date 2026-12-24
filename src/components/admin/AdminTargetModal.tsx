import React, { useEffect, useMemo, useState } from 'react';
import { X } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useToast } from '../../context/ToastContext';
import type {
  AdminDepartmentSlug,
  DepartmentTarget,
  EmployeeTarget,
  Profile,
  TargetLifecycleStatus,
  TargetPeriodType,
} from '../../types/crm';
import {
  ADMIN_DEPARTMENT_CONFIGS,
  formatPeriodLabel,
  periodStartKey,
  targetLifecycleStatus,
  toKathmanduDateKey,
} from '../../lib/adminDepartments';

export type AdminTargetModalMode =
  | {
      type: 'department';
      departmentSlug: AdminDepartmentSlug;
      existing?: DepartmentTarget | null;
      metricKey?: string;
    }
  | {
      type: 'employee';
      departmentSlug: AdminDepartmentSlug;
      profile: Profile;
      existing?: EmployeeTarget | null;
      metricKey?: string;
    };

interface AdminTargetModalProps {
  isOpen: boolean;
  mode: AdminTargetModalMode | null;
  periodType: TargetPeriodType;
  periodStart: string;
  onClose: () => void;
  onSaved: () => void;
}

const STATUS_OPTIONS: ReadonlyArray<{ value: TargetLifecycleStatus; label: string }> = [
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'archived', label: 'Archived' },
];

export const AdminTargetModal: React.FC<AdminTargetModalProps> = ({
  isOpen,
  mode,
  periodType,
  periodStart,
  onClose,
  onSaved,
}) => {
  const { showToast } = useToast();
  const config = mode ? ADMIN_DEPARTMENT_CONFIGS[mode.departmentSlug] : null;
  const metrics = useMemo(() => config?.targetMetrics ?? [], [config]);

  const [metric, setMetric] = useState('');
  const [targetValue, setTargetValue] = useState('');
  const [status, setStatus] = useState<TargetLifecycleStatus>('active');
  const [notes, setNotes] = useState('');
  const [effectivePeriodType, setEffectivePeriodType] = useState<TargetPeriodType>(periodType);
  const [effectivePeriodStart, setEffectivePeriodStart] = useState(periodStart);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen || !mode || !config) return;
    const existingMetric = mode.existing?.metric || mode.metricKey || config.targetMetrics[0]?.key || '';
    setMetric(existingMetric);
    setTargetValue(mode.existing ? String(mode.existing.target_value) : '');
    setStatus(targetLifecycleStatus(mode.existing?.status));
    setNotes(mode.existing?.notes || '');
    setEffectivePeriodType(mode.existing?.period_type || periodType);
    setEffectivePeriodStart(mode.existing?.period_start || periodStart);
  }, [isOpen, mode, config, periodType, periodStart]);

  useEffect(() => {
    if (!isOpen) return;
    setEffectivePeriodStart((prev) => periodStartKey(effectivePeriodType, prev));
  }, [effectivePeriodType, isOpen]);

  if (!isOpen || !mode || !config) return null;

  const selectedMetric = metrics.find((m) => m.key === metric) ?? metrics[0];
  const title =
    mode.type === 'department'
      ? `${config.name} Department Target`
      : `Target for ${mode.profile.full_name || mode.profile.email}`;
  const referenceDate = toKathmanduDateKey();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMetric) {
      showToast('Select a target metric.', 'error');
      return;
    }
    if (!targetValue.trim()) {
      showToast('Enter a target value.', 'error');
      return;
    }
    const numeric = Number(targetValue);
    if (!Number.isFinite(numeric) || numeric < 0) {
      showToast('Target value must be a non-negative number.', 'error');
      return;
    }

    try {
      setSaving(true);
      if (mode.type === 'department') {
        await crmStore.upsertDepartmentTarget({
          department_code: mode.departmentSlug,
          period_type: effectivePeriodType,
          period_start: effectivePeriodStart,
          metric: selectedMetric.key,
          target_value: numeric,
          status,
          notes: notes.trim() || null,
        });
      } else {
        await crmStore.upsertEmployeeTarget({
          user_id: mode.profile.id,
          department_code: mode.departmentSlug,
          period_type: effectivePeriodType,
          period_start: effectivePeriodStart,
          metric: selectedMetric.key,
          target_value: numeric,
          status,
          notes: notes.trim() || null,
        });
      }
      showToast('Target saved', 'success');
      onSaved();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save target', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {formatPeriodLabel(effectivePeriodType, effectivePeriodStart)} · {config.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close target editor"
            className="crm-icon-btn"
          >
            <X weight="bold" size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="target-metric" className="crm-label">
                Metric
              </label>
              <select
                id="target-metric"
                value={metric}
                onChange={(e) => setMetric(e.target.value)}
                className="crm-select w-full"
              >
                {metrics.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="target-value" className="crm-label">
                Target Value
              </label>
              <input
                id="target-value"
                type="number"
                required
                min={0}
                step="any"
                value={targetValue}
                onChange={(e) => setTargetValue(e.target.value)}
                className="crm-input w-full tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="target-period-type" className="crm-label">
                Period Type
              </label>
              <select
                id="target-period-type"
                value={effectivePeriodType}
                onChange={(e) => setEffectivePeriodType(e.target.value as TargetPeriodType)}
                className="crm-select w-full"
              >
                <option value="month">Monthly</option>
                <option value="quarter">Quarterly</option>
                <option value="year">Yearly</option>
              </select>
            </div>

            <div>
              <label htmlFor="target-period-start" className="crm-label">
                Period Start
              </label>
              <input
                id="target-period-start"
                type="date"
                value={effectivePeriodStart}
                onChange={(e) =>
                  setEffectivePeriodStart(
                    periodStartKey(effectivePeriodType, e.target.value || referenceDate),
                  )
                }
                className="crm-input w-full tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="target-status" className="crm-label">
                Status
              </label>
              <select
                id="target-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as TargetLifecycleStatus)}
                className="crm-select w-full"
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="target-notes" className="crm-label">
              Notes
            </label>
            <textarea
              id="target-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional context for this target..."
              className="crm-textarea"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} className="crm-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="crm-btn-primary">
              {saving ? 'Saving...' : 'Save Target'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};