import React from 'react';
import { MagnifyingGlass, Plus, Kanban, CalendarBlank, Table, ArrowsClockwise } from '@phosphor-icons/react';
import type { LeadInterest, LeadSource } from '@/types/crm';
import { LEAD_INTERESTS, LEAD_SOURCE_LABELS } from '@/types/crm';
import type { Profile } from '@/types/crm';

export type PipelineView = 'board' | 'calendar' | 'list';

export interface PipelineToolbarProps {
  view: PipelineView;
  onViewChange: (view: PipelineView) => void;
  search: string;
  onSearchChange: (value: string) => void;
  interest: LeadInterest | 'all';
  onInterestChange: (value: LeadInterest | 'all') => void;
  source: LeadSource | 'all';
  onSourceChange: (value: LeadSource | 'all') => void;
  dateFrom: string;
  dateTo: string;
  onDateFromChange: (value: string) => void;
  onDateToChange: (value: string) => void;
  overdueOnly: boolean;
  onOverdueOnlyChange: (value: boolean) => void;
  ownerId: string;
  onOwnerChange: (value: string) => void;
  showOwnerFilter?: boolean;
  owners?: Profile[];
  onAddLead?: () => void;
  onRefresh?: () => void;
  readOnly?: boolean;
}

export const PipelineToolbar: React.FC<PipelineToolbarProps> = ({
  view,
  onViewChange,
  search,
  onSearchChange,
  interest,
  onInterestChange,
  source,
  onSourceChange,
  dateFrom,
  dateTo,
  onDateFromChange,
  onDateToChange,
  overdueOnly,
  onOverdueOnlyChange,
  ownerId,
  onOwnerChange,
  showOwnerFilter = false,
  owners = [],
  onAddLead,
  onRefresh,
  readOnly = false,
}) => {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="tablist">
          {([
            { id: 'board', label: 'Board', icon: Kanban },
            { id: 'calendar', label: 'Calendar', icon: CalendarBlank },
            { id: 'list', label: 'List', icon: Table },
          ] as const).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              onClick={() => onViewChange(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md transition-colors ${
                view === id
                  ? 'bg-digo-sky text-white font-semibold shadow-sm'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            className="crm-btn-ghost inline-flex items-center gap-1"
            onClick={onRefresh}
            title="Refresh"
          >
            <ArrowsClockwise size={15} />
          </button>
          {onAddLead && !readOnly && (
            <button
              type="button"
              className="crm-btn-primary inline-flex items-center gap-1.5"
              onClick={onAddLead}
            >
              <Plus size={15} />
              Add Lead
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <MagnifyingGlass size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            className="crm-input pl-8 w-56 text-xs"
            placeholder="Search leads, company, city…"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </div>

        <select
          className="crm-input text-xs w-40"
          value={interest}
          onChange={(event) => onInterestChange(event.target.value as LeadInterest | 'all')}
        >
          <option value="all">All services</option>
          {LEAD_INTERESTS.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>

        <select
          className="crm-input text-xs w-40"
          value={source}
          onChange={(event) => onSourceChange(event.target.value as LeadSource | 'all')}
        >
          <option value="all">All sources</option>
          {Object.entries(LEAD_SOURCE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>

        <input
          type="date"
          className="crm-input text-xs w-36"
          value={dateFrom}
          onChange={(event) => onDateFromChange(event.target.value)}
          title="Created from"
        />
        <input
          type="date"
          className="crm-input text-xs w-36"
          value={dateTo}
          onChange={(event) => onDateToChange(event.target.value)}
          title="Created to"
        />

        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
          <input
            type="checkbox"
            checked={overdueOnly}
            onChange={(event) => onOverdueOnlyChange(event.target.checked)}
          />
          Overdue only
        </label>

        {showOwnerFilter && (
          <select
            className="crm-input text-xs w-44"
            value={ownerId}
            onChange={(event) => onOwnerChange(event.target.value)}
          >
            <option value="all">All owners</option>
            {owners.map((owner) => (
              <option key={owner.id} value={owner.id}>
                {owner.full_name}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
};

export default PipelineToolbar;