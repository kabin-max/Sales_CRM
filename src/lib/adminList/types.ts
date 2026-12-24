import type React from 'react';

export type AdminModuleId =
  | 'sales-leads'
  | 'sales-clients'
  | 'sales-follow-ups'
  | 'sales-partners'
  | 'sales-inquiries'
  | 'support-tickets'
  | 'support-inquiries'
  | 'support-consultations'
  | 'support-ops-handoffs'
  | 'marketing-blogs'
  | 'marketing-careers'
  | 'marketing-partner-listings'
  | 'hr-applications'
  | 'hr-leave-requests'
  | 'hr-email-requests'
  | 'hr-employees'
  | 'finance-billing'
  | 'finance-accounts-handoffs'
  | 'workspace-daily-logs'
  | 'workspace-leave'
  | 'workspace-requests';

export interface AdminRecord<T = unknown> {
  id: string;
  raw: T;
  ownerId: string | null;
  ownerName: string;
  ownerEmail: string;
  ownerDepartment: string;
  status: string;
  source: string;
  date: string;
  searchText: string;
}

export interface AdminListQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string;
  ownerId?: string;
  source?: string;
  dateFrom?: string;
  dateTo?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}

export interface AdminListSummaryCard {
  label: string;
  value: number | string;
  tone?: 'blue' | 'emerald' | 'amber' | 'rose' | 'neutral';
}

export interface AdminListResult<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
  summary: AdminListSummaryCard[];
}

export interface AdminColumn<T> {
  key: string;
  label: string;
  sortable?: boolean;
  className?: string;
  render: (row: T) => React.ReactNode;
  csv?: (row: T) => string | number | null | undefined;
}

export interface AdminFilterOption {
  value: string;
  label: string;
}

export interface AdminRowAction<T> {
  id: string;
  label: string;
  tone?: 'default' | 'danger';
  isVisible?: (row: T) => boolean;
  /** Shown after the action succeeds. */
  successMessage: string;
  run: (row: T) => Promise<void> | void;
}

export interface AdminModuleConfig<T = Record<string, unknown>> {
  id: AdminModuleId;
  title: string;
  description: string;
  route: string;
  columns: AdminColumn<T>[];
  ownerOptions?: AdminFilterOption[];
  loadOwnerOptions?: () => Promise<AdminFilterOption[]>;
  statusOptions?: AdminFilterOption[];
  sourceOptions?: AdminFilterOption[];
  searchPlaceholder?: string;
  ownerLabel?: string;
  getOwnerId?: (row: T) => string | null | undefined;
  getOwnerName?: (row: T) => string | null | undefined;
  getOwnerEmail?: (row: T) => string | null | undefined;
  getStatus?: (row: T) => string | null | undefined;
  getSource?: (row: T) => string | null | undefined;
  getDate?: (row: T) => string | null | undefined;
  getSearchText?: (row: T) => string;
  getSortValue?: (row: T, key: string) => string | number;
  load: (query: AdminListQuery) => Promise<AdminListResult<T>>;
  actions?: AdminRowAction<T>[];
  emptyTitle?: string;
  emptyDescription?: string;
}