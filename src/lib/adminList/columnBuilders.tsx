import React from 'react';
import type { AdminColumn, AdminRecord } from './types';
import { formatDate } from './helpers';
import { StatusBadge } from '@/components/admin/AdminListPage';

export function ownerColumn(): AdminColumn<AdminRecord> {
  return {
    key: 'owner',
    label: 'Owner / Assigned to',
    sortable: true,
    render: (row) => (
      <div className="min-w-0">
        <div className="font-medium text-slate-800">{row.ownerName}</div>
        {row.ownerEmail && <div className="truncate text-[11px] text-slate-500">{row.ownerEmail}</div>}
      </div>
    ),
    csv: (row) => `${row.ownerName} <${row.ownerEmail}>`,
  };
}

export function statusColumn(label = 'Status'): AdminColumn<AdminRecord> {
  return {
    key: 'status',
    label,
    sortable: true,
    render: (row) => <StatusBadge status={row.status} />,
    csv: (row) => row.status,
  };
}

export function dateColumn(label = 'Date'): AdminColumn<AdminRecord> {
  return {
    key: 'date',
    label,
    sortable: true,
    render: (row) => formatDate(row.date),
    csv: (row) => row.date,
  };
}

export function textColumn(
  key: string,
  label: string,
  getValue: (row: AdminRecord) => React.ReactNode,
  getCsv?: (row: AdminRecord) => string | number | null | undefined
): AdminColumn<AdminRecord> {
  return { key, label, render: getValue, csv: getCsv };
}

export function personColumn(
  key: string,
  label: string,
  getName: (row: AdminRecord) => string,
  getMeta?: (row: AdminRecord) => string | undefined
): AdminColumn<AdminRecord> {
  return {
    key,
    label,
    render: (row) => (
      <div className="min-w-0 max-w-xs">
        <div className="font-semibold text-slate-900">{getName(row)}</div>
        {getMeta && <div title={getMeta(row)} className="truncate text-[11px] text-slate-500">{getMeta(row) || '—'}</div>}
      </div>
    ),
    csv: getName,
  };
}