import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, DownloadSimple, MagnifyingGlass } from '@phosphor-icons/react';
import * as XLSX from 'xlsx';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { cmsService } from '@/lib/cmsService';
import { downloadCsv } from '@/lib/adminList/utils';
import {
  CUSTOM_FIELDS_UPDATED_EVENT,
  createCustomFieldClient,
  isPartnerCustomFieldsEnabled,
  type ExportRow,
  type FieldView,
} from '@/lib/customFields/client';
import { FIELD_TYPES, FIELD_TYPE_META, displayValue, type FieldType } from '@/lib/customFields/fieldTypes';

type Status = 'active' | 'inactive' | 'all';

/** Finance overview of every partner custom field the user can see, with search and export. */
export const PartnerFieldsPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const client = useMemo(() => createCustomFieldClient(profile), [profile]);
  const [fields, setFields] = useState<FieldView[]>([]);
  const [orphans, setOrphans] = useState<FieldView[]>([]);
  const [partnerNames, setPartnerNames] = useState<Record<string, string>>({});
  const [canErase, setCanErase] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [type, setType] = useState<FieldType | 'all'>('all');
  const [status, setStatus] = useState<Status>('active');

  const load = useCallback(async () => {
    try {
      setError(null);
      const [me, list, partners] = await Promise.all([
        client.me(),
        client.listAll(true),
        cmsService.listPartnerProfiles().catch(() => []),
      ]);
      setFields(list);
      setPartnerNames(Object.fromEntries(partners.map((p) => [p.id, p.company_name])));
      setCanErase(me.set.erase);
      setOrphans(me.set.manage ? await client.orphans() : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load custom fields.');
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener(CUSTOM_FIELDS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(CUSTOM_FIELDS_UPDATED_EVENT, refresh);
  }, [load]);

  const partnerName = (id: string) => partnerNames[id] ?? 'Unknown partner';

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return fields.filter((f) => {
      if (status === 'active' && !f.is_active) return false;
      if (status === 'inactive' && f.is_active) return false;
      if (type !== 'all' && f.field_type !== type) return false;
      if (!q) return true;
      return [partnerName(f.partner_id), f.label, f.api_key, displayValue(f, f.value)].join(' ').toLowerCase().includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fields, query, type, status, partnerNames]);

  async function exportAs(format: 'csv' | 'xlsx') {
    try {
      const partnerIds = [...new Set(visible.map((f) => f.partner_id))];
      if (partnerIds.length === 0) {
        showToast('Nothing to export with the current filters.', 'error');
        return;
      }
      const ids = new Set(visible.map((f) => `${f.partner_id}|${f.api_key}`));
      const rows = (await client.exportRows(partnerIds, status !== 'active')).filter((r: ExportRow) => ids.has(`${r.partner_id}|${r.api_key}`));
      const table = rows.map((r) => ({
        Partner: partnerName(r.partner_id),
        'Partner ID': r.partner_id,
        Field: r.field_label,
        'API key': r.api_key,
        Type: FIELD_TYPE_META[r.field_type].label,
        Value: r.value,
        Currency: r.currency_code,
        Required: r.required ? 'Yes' : 'No',
        Status: r.status === 'active' ? 'Active' : 'Inactive',
        'Updated by': r.updated_by,
        'Updated at': r.updated_at,
      }));
      const stamp = new Date().toISOString().slice(0, 10);
      if (format === 'csv') {
        downloadCsv(`partner-custom-fields-${stamp}.csv`, table);
      } else {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(table), 'Custom fields');
        XLSX.writeFile(wb, `partner-custom-fields-${stamp}.xlsx`);
      }
      showToast(`Exported ${table.length} ${table.length === 1 ? 'field' : 'fields'}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed.', 'error');
    }
  }

  async function reassign(f: FieldView) {
    const options = Object.entries(partnerNames).map(([id, name]) => `${name} — ${id}`).join('\n');
    const id = window.prompt(`Move "${f.label}" to which partner? Paste the partner ID.\n\n${options}`);
    if (!id) return;
    try {
      await client.reassign(f.id, id.trim());
      showToast(`${f.label} moved to ${partnerName(id.trim())}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not move the field.', 'error');
    }
  }

  if (!isPartnerCustomFieldsEnabled()) {
    return (
      <div className="crm-card p-6 text-sm text-slate-600">Partner custom fields are turned off in this environment.</div>
    );
  }

  return (
    <div className="crm-page space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/finance/billing" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
            <ArrowLeft size={12} /> Invoices &amp; Billing
          </Link>
          <h2 className="font-display mt-1 text-lg font-bold text-slate-900">Partner custom fields</h2>
          <p className="mt-0.5 text-xs text-slate-500">Fields Finance has added to individual partners. To add one, open the partner from Invoices &amp; Billing.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="crm-btn-secondary" onClick={() => void exportAs('csv')} disabled={loading}>
            <DownloadSimple size={14} /> Export CSV
          </button>
          <button type="button" className="crm-btn-secondary" onClick={() => void exportAs('xlsx')} disabled={loading}>
            <DownloadSimple size={14} /> Export Excel
          </button>
        </div>
      </div>

      <div className="crm-card flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[14rem] flex-1">
          <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            aria-label="Search fields"
            className="crm-input w-full pl-8"
            placeholder="Search partner, field or value"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select aria-label="Type" className="crm-select" value={type} onChange={(e) => setType(e.target.value as FieldType | 'all')}>
          <option value="all">All types</option>
          {FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_META[t].label}</option>)}
        </select>
        <select aria-label="Status" className="crm-select" value={status} onChange={(e) => setStatus(e.target.value as Status)}>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="all">Active and inactive</option>
        </select>
      </div>

      {error ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <span>{error}</span>
          <button type="button" className="crm-btn-secondary h-7 px-2.5" onClick={() => void load()}>Try again</button>
        </div>
      ) : (
        <div className="crm-card overflow-x-auto">
          <table className="crm-table w-full">
            <thead>
              <tr>
                <th>Partner</th>
                <th>Field</th>
                <th>Type</th>
                <th>Value</th>
                <th>Status</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} className="py-6 text-center text-xs text-slate-500">Loading…</td></tr>
              ) : visible.length === 0 ? (
                <tr><td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                  {fields.length === 0 ? 'No partner has custom fields yet.' : 'No fields match these filters.'}
                </td></tr>
              ) : (
                visible.map((f) => (
                  <tr key={f.id}>
                    <td className="text-xs text-slate-800">{partnerName(f.partner_id)}</td>
                    <td>
                      <div className="text-xs font-medium text-slate-800">{f.label}</div>
                      <div className="font-mono text-[10px] text-slate-400">{f.api_key}</div>
                    </td>
                    <td className="text-xs text-slate-600">{FIELD_TYPE_META[f.field_type].label}</td>
                    <td className="max-w-[20rem] whitespace-pre-wrap break-words text-xs text-slate-800">{displayValue(f, f.value)}</td>
                    <td className="space-x-1 whitespace-nowrap">
                      <span className={`crm-badge ${f.is_active ? 'crm-badge-emerald' : 'crm-badge-neutral'}`}>{f.is_active ? 'Active' : 'Inactive'}</span>
                      {f.missing_required && <span className="crm-badge crm-badge-amber">Missing value</span>}
                    </td>
                    <td className="whitespace-nowrap text-[11px] text-slate-500">
                      {f.value_updated_at ? new Date(f.value_updated_at).toLocaleDateString() : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {orphans.length > 0 && (
        <div className="crm-card p-4">
          <h2 className="text-sm font-semibold text-slate-900">Fields of deleted partners ({orphans.length})</h2>
          <p className="mt-0.5 text-xs text-slate-500">These partners were deleted in the CMS. The fields are kept for 30 days in case that was a mistake.</p>
          <ul className="mt-3 divide-y divide-slate-100">
            {orphans.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                <span>
                  <span className="font-medium text-slate-800">{f.label}</span>
                  <span className="ml-2 font-mono text-[10px] text-slate-400">{f.partner_id}</span>
                </span>
                {canErase && (
                  <button type="button" className="crm-btn-secondary h-7 px-2.5" onClick={() => void reassign(f)}>
                    Move to another partner
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default PartnerFieldsPage;
