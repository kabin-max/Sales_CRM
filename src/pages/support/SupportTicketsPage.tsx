import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowsClockwise,
  ChatCircleText,
  Headset,
  MagnifyingGlass,
  Robot,
  WarningOctagon,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { cmsService } from '../../lib/cmsService';
import { cmsRealtimeClient, isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { CmsSupportTicket, CmsSupportTicketStatus } from '../../types/cms';

const CATEGORIES = [
  { value: 'all', label: 'All Categories' },
  { value: 'billing_and_invoice', label: 'Billing & Invoice' },
  { value: 'aws_technical', label: 'AWS Technical' },
  { value: 'account_and_kyc', label: 'Account & KYC' },
  { value: 'credits_and_discounts', label: 'Credits & Discounts' },
  { value: 'agreement', label: 'Partner Agreement' },
  { value: 'general', label: 'General' },
];

const STATUS_BADGE: Record<CmsSupportTicketStatus, { label: string; cls: string }> = {
  open: { label: 'Open', cls: 'crm-badge-neutral' },
  ai_responded: { label: 'AI Responded', cls: 'crm-badge-neutral' },
  escalated: { label: 'Escalated', cls: 'crm-badge-rose' },
  in_progress: { label: 'In Progress', cls: 'crm-badge-blue' },
  waiting_for_partner: { label: 'Waiting Partner', cls: 'crm-badge-amber' },
  resolved: { label: 'Resolved', cls: 'crm-badge-emerald' },
  closed: { label: 'Closed', cls: 'crm-badge-neutral' },
};

const PRIORITY_BADGE: Record<string, string> = {
  urgent: 'crm-badge-rose',
  high: 'crm-badge-amber',
  medium: 'crm-badge-blue',
  low: 'crm-badge-neutral',
};

const SupportTicketsPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [tickets, setTickets] = useState<CmsSupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const loadTickets = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const list = await cmsService.listSupportTickets(profile);
        setTickets(list);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to load support tickets', 'error');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [profile, showToast]
  );

  useEffect(() => {
    void loadTickets(false);

    const onLocalUpdate = () => void loadTickets(true);
    window.addEventListener('cms-data-updated', onLocalUpdate);

    const sb = cmsRealtimeClient ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      const channel = sb
        .channel('crm-support-tickets-list')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'support_tickets' }, () => {
          void loadTickets(true);
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'support_ticket_messages' }, () => {
          void loadTickets(true);
        })
        .subscribe();

      return () => {
        window.removeEventListener('cms-data-updated', onLocalUpdate);
        void sb.removeChannel(channel);
      };
    }

    return () => {
      window.removeEventListener('cms-data-updated', onLocalUpdate);
    };
  }, [loadTickets]);

  const counts = useMemo(() => {
    const escalated = tickets.filter((t) => t.status === 'escalated').length;
    const inProgress = tickets.filter((t) => t.status === 'in_progress').length;
    const waiting = tickets.filter((t) => t.status === 'waiting_for_partner').length;
    return {
      total: tickets.length,
      escalated,
      inProgress,
      waiting,
    };
  }, [tickets]);

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (q) {
        const haystack = [
          t.ticket_number,
          t.subject,
          t.partner_profiles?.company_name || '',
          t.partner_profiles?.email || '',
          t.last_partner_sender_name || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [tickets, statusFilter, categoryFilter, searchQuery]);

  const toggleStatusCard = (target: string) => {
    setStatusFilter((prev) => (prev === target ? 'all' : target));
  };

  const formatActivity = (iso: string) => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="crm-page">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">Support Tickets</h1>
            <p className="text-xs text-slate-500">
              Partner portal support queue, AI escalations, and human agent conversations.
            </p>
          </div>
          {counts.escalated > 0 && (
            <button
              type="button"
              onClick={() => toggleStatusCard('escalated')}
              className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
            >
              <WarningOctagon aria-hidden="true" weight="fill" size={14} />
              <span>{counts.escalated} Escalated</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => void loadTickets(true)}
          disabled={refreshing}
          className="crm-btn-secondary h-9"
        >
          <ArrowsClockwise
            aria-hidden="true"
            weight="bold"
            size={14}
            className={refreshing ? 'animate-spin' : ''}
          />
          <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {/* 4 Interactive KPI Filter Cards */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`crm-kpi-card text-left ${statusFilter === 'all' ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">Total Tickets</span>
          <div className="mt-2 crm-kpi-value">{counts.total}</div>
          <p className="mt-1 text-xs text-slate-500">All partner conversations</p>
        </button>

        <button
          type="button"
          onClick={() => toggleStatusCard('escalated')}
          className={`crm-kpi-card text-left ${statusFilter === 'escalated' ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label text-rose-700">Escalated</span>
          <div className="mt-2 crm-kpi-value text-rose-700">{counts.escalated}</div>
          <p className="mt-1 text-xs text-slate-500">Needs immediate agent attention</p>
        </button>

        <button
          type="button"
          onClick={() => toggleStatusCard('in_progress')}
          className={`crm-kpi-card text-left ${statusFilter === 'in_progress' ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label text-blue-700">In Progress</span>
          <div className="mt-2 crm-kpi-value text-blue-700">{counts.inProgress}</div>
          <p className="mt-1 text-xs text-slate-500">Assigned to support agent</p>
        </button>

        <button
          type="button"
          onClick={() => toggleStatusCard('waiting_for_partner')}
          className={`crm-kpi-card text-left ${
            statusFilter === 'waiting_for_partner' ? 'crm-kpi-card-active' : ''
          }`}
        >
          <span className="crm-kpi-label text-amber-700">Waiting for Partner</span>
          <div className="mt-2 crm-kpi-value text-amber-700">{counts.waiting}</div>
          <p className="mt-1 text-xs text-slate-500">Awaiting partner reply</p>
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="crm-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <MagnifyingGlass
                aria-hidden="true"
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ticket #, subject, partner, email..."
                className="crm-input h-9 w-full pl-8 text-xs"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="crm-select h-9 text-xs"
              aria-label="Filter by category"
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="crm-select h-9 text-xs"
              aria-label="Filter by status"
            >
              <option value="all">All Statuses</option>
              <option value="escalated">Escalated</option>
              <option value="in_progress">In Progress</option>
              <option value="waiting_for_partner">Waiting for Partner</option>
              <option value="open">Open</option>
              <option value="ai_responded">AI Responded</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
          </div>

          {(statusFilter !== 'all' || categoryFilter !== 'all' || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setCategoryFilter('all');
                setSearchQuery('');
              }}
              className="crm-btn-ghost h-8 text-xs"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Tickets Table */}
      <div className="crm-card overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-2">
            <div className="crm-skeleton h-10 w-full" />
            <div className="crm-skeleton h-10 w-full" />
            <div className="crm-skeleton h-10 w-full" />
          </div>
        ) : filteredTickets.length === 0 ? (
          <div className="crm-empty py-14">
            <ChatCircleText aria-hidden="true" weight="duotone" size={32} className="text-slate-400" />
            <p className="mt-2 text-sm font-semibold text-slate-700">No support tickets found</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Try clearing active status/category filters or searching another term.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Ticket #</th>
                  <th>Subject &amp; Reporter</th>
                  <th>Mode</th>
                  <th>Partner</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th className="text-right">Last Activity</th>
                </tr>
              </thead>
              <tbody>
                {filteredTickets.map((ticket) => {
                  const statusCfg = STATUS_BADGE[ticket.status] || {
                    label: ticket.status,
                    cls: 'crm-badge-neutral',
                  };
                  const hasPartnerReply = ticket.last_sender_type === 'partner';
                  return (
                    <tr
                      key={ticket.id}
                      onClick={() => navigate(`/support/tickets/${ticket.id}`)}
                      className="cursor-pointer transition-colors hover:bg-slate-50"
                    >
                      <td className="whitespace-nowrap font-mono text-xs font-semibold text-blue-700">
                        <Link
                          to={`/support/tickets/${ticket.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="hover:underline"
                        >
                          {ticket.ticket_number}
                        </Link>
                      </td>
                      <td className="max-w-md">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{ticket.subject}</span>
                          {hasPartnerReply && (
                            <span className="crm-badge crm-badge-amber text-[10px]">
                              Partner Reply
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {(ticket.category || 'general').replace(/_/g, ' ')}
                          {ticket.last_partner_sender_name
                            ? ` · Reporter: ${ticket.last_partner_sender_name}`
                            : ''}
                          {(ticket.assigned_name || ticket.assigned_admin_email)
                            ? ` · Assigned: ${ticket.assigned_name || ticket.assigned_admin_email}`
                            : ''}
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        {ticket.handler_mode === 'human' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                            <Headset aria-hidden="true" weight="bold" size={12} />
                            <span>Human</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                            <Robot aria-hidden="true" weight="bold" size={12} />
                            <span>AI Bot</span>
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="text-xs font-medium text-slate-800">
                          {ticket.partner_profiles?.company_name || 'Partner Account'}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {ticket.partner_profiles?.email || '—'}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`crm-badge capitalize ${
                            PRIORITY_BADGE[ticket.priority] || 'crm-badge-neutral'
                          }`}
                        >
                          {ticket.priority}
                        </span>
                      </td>
                      <td>
                        <span className={`crm-badge ${statusCfg.cls}`}>{statusCfg.label}</span>
                      </td>
                      <td className="whitespace-nowrap text-right font-mono text-[11px] tabular-nums text-slate-500">
                        {formatActivity(ticket.last_message_at || ticket.created_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default SupportTicketsPage;
