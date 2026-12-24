import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  CaretDown,
  CaretRight,
  Headset,
  Paperclip,
  PaperPlaneRight,
  Robot,
  UserCircle,
  WarningCircle,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { cmsService } from '../../lib/cmsService';
import { crmStore } from '../../lib/crmStore';
import { supportAssignees } from '../../lib/supportAssignment';
import { cmsRealtimeClient, isSupabaseConfigured, supabase } from '../../lib/supabase';
import {
  isAdminProfile,
  isEmployeeProfile,
  isTeamLeadProfile,
  normalizeDepartmentCode,
} from '../../lib/rbac';
import type { Profile } from '../../types/crm';
import type {
  CmsSupportMessage,
  CmsSupportTicket,
  CmsSupportTicketStatus,
} from '../../types/cms';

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

const SupportTicketDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { profile } = useAuth();
  const { showToast } = useToast();

  const canAssignTicket =
    !isEmployeeProfile(profile) &&
    (isAdminProfile(profile) ||
      (isTeamLeadProfile(profile) && normalizeDepartmentCode(profile?.role) === 'support'));

  const [ticket, setTicket] = useState<CmsSupportTicket | null>(null);
  const [messages, setMessages] = useState<CmsSupportMessage[]>([]);
  const [teamMembers, setTeamMembers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [showStatusMenu, setShowStatusMenu] = useState(false);

  const [expandedMsgIds, setExpandedMsgIds] = useState<Record<string, boolean>>({});
  const [expandedCitations, setExpandedCitations] = useState<Record<string, boolean>>({});
  const threadEndRef = useRef<HTMLDivElement>(null);

  const loadThread = useCallback(
    async (silent = false) => {
      if (!id) return;
      if (!silent) setLoading(true);
      try {
        const [res, profiles] = await Promise.all([
          cmsService.getSupportTicketDetail(id, profile),
          crmStore.getProfiles().catch(() => []),
        ]);
        setTicket(res.ticket);
        setMessages(res.messages);
        setTeamMembers(profiles.filter((p) => p.status === 'active'));
        setNotFound(false);
      } catch {
        setNotFound(true);
      } finally {
        setLoading(false);
      }
    },
    [id, profile]
  );

  useEffect(() => {
    void loadThread(false);

    const onLocalUpdate = () => void loadThread(true);
    window.addEventListener('cms-data-updated', onLocalUpdate);

    const sb = cmsRealtimeClient ?? (isSupabaseConfigured ? supabase : null);
    if (id && sb) {
      const channel = sb
        .channel(`support-ticket-thread-${id}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'support_ticket_messages',
            filter: `ticket_id=eq.${id}`,
          },
          (payload) => {
            const incoming = payload.new as CmsSupportMessage;
            setMessages((prev) =>
              prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
            );
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'support_tickets',
            filter: `id=eq.${id}`,
          },
          (payload) => {
            setTicket((prev) =>
              prev ? { ...prev, ...(payload.new as Partial<CmsSupportTicket>) } : prev
            );
          }
        )
        .subscribe();

      return () => {
        window.removeEventListener('cms-data-updated', onLocalUpdate);
        void sb.removeChannel(channel);
      };
    }

    return () => {
      window.removeEventListener('cms-data-updated', onLocalUpdate);
    };
  }, [id, loadThread]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleTakeOver = async () => {
    if (!ticket) return;
    setUpdatingStatus(true);
    try {
      const { updates, systemMessage } = await cmsService.takeOverSupportTicketFromAi(
        ticket,
        profile?.email
      );
      setTicket((prev) => (prev ? { ...prev, ...updates } : prev));
      if (systemMessage) {
        setMessages((prev) =>
          prev.some((m) => m.id === systemMessage.id) ? prev : [...prev, systemMessage]
        );
      }
      showToast('Ticket handed over to human support agent', 'success');
      setShowStatusMenu(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to take over ticket', 'error');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleStatusChange = async (newStatus: CmsSupportTicketStatus) => {
    if (!ticket) return;
    setUpdatingStatus(true);
    try {
      const { updates, systemMessage } = await cmsService.updateSupportTicketStatus(
        ticket,
        newStatus,
        profile?.email
      );
      setTicket((prev) => (prev ? { ...prev, ...updates } : prev));
      if (systemMessage) {
        setMessages((prev) =>
          prev.some((m) => m.id === systemMessage.id) ? prev : [...prev, systemMessage]
        );
      }
      showToast(`Ticket status changed to ${newStatus.replace(/_/g, ' ')}`, 'success');
      setShowStatusMenu(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update ticket status', 'error');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleSendReply = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!ticket || !replyText.trim() || sending) return;
    setSending(true);
    try {
      const { message, updates } = await cmsService.sendSupportReply({
        ticket,
        message: replyText.trim(),
        actorId: profile?.id,
        actorEmail: profile?.email,
      });
      setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
      setTicket((prev) => (prev ? { ...prev, ...updates } : prev));
      setReplyText('');
      showToast('Reply sent to partner', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send reply', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleAssigneeChange = async (memberId: string) => {
    if (!ticket) return;
    const member = teamMembers.find((m) => m.id === memberId) || null;
    setUpdatingStatus(true);
    try {
      await cmsService.assignSupportTicket(
        ticket.id,
        {
          assignedEmail: member?.email || null,
          assignedTo: member?.id || null,
          assignedName: member?.fullName || member?.full_name || null,
        },
        profile
      );
      setTicket((prev) =>
        prev
          ? {
              ...prev,
              assigned_admin_email: member?.email || null,
              assigned_to: member?.id || null,
              assigned_name: member?.fullName || member?.full_name || null,
            }
          : prev
      );
      showToast(
        member
          ? `Assigned ticket to ${member.fullName || member.full_name || member.email}`
          : 'Unassigned ticket',
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to assign ticket', 'error');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleOpenAttachment = async (path: string) => {
    try {
      await cmsService.openSupportAttachment(path);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to open attachment', 'error');
    }
  };

  if (loading) {
    return (
      <div className="crm-page">
        <div className="crm-skeleton h-24 w-full" />
        <div className="crm-skeleton h-80 w-full" />
      </div>
    );
  }

  if (notFound || !ticket) {
    return (
      <div className="crm-page">
        <div className="crm-card p-10 text-center">
          <p className="text-sm font-semibold text-slate-800">Support ticket not found.</p>
          <Link to="/support/tickets" className="crm-btn-secondary mt-4 inline-flex">
            <ArrowLeft aria-hidden="true" weight="bold" size={14} />
            <span>Back to Support Tickets</span>
          </Link>
        </div>
      </div>
    );
  }

  const statusCfg = STATUS_BADGE[ticket.status] || {
    label: ticket.status,
    cls: 'crm-badge-neutral',
  };

  return (
    <div className="crm-page max-w-5xl">
      {/* Top Nav + Status Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/support/tickets" className="crm-btn-secondary h-8">
          <ArrowLeft aria-hidden="true" weight="bold" size={14} />
          <span>Back to Tickets</span>
        </Link>

        <div className="relative flex flex-wrap items-center gap-2">
          {canAssignTicket ? (
            <select
              aria-label="Assign ticket to support member"
              value={ticket.assigned_admin_email || ''}
              disabled={updatingStatus}
              onChange={(e) => {
                const selectedMember = teamMembers.find((m) => m.email === e.target.value);
                void handleAssigneeChange(selectedMember?.id || '');
              }}
              className="crm-select h-8 text-xs"
            >
              <option value="">Unassigned Agent</option>
              {supportAssignees(teamMembers, ticket.assigned_admin_email).map((m) => (
                <option key={m.id} value={m.email}>
                  {m.fullName || m.full_name || m.email} ({normalizeDepartmentCode(m.role)})
                </option>
              ))}
            </select>
          ) : (
            <span className="crm-badge crm-badge-neutral text-[11px]">
              Agent: {ticket.assigned_name || ticket.assigned_admin_email || 'Unassigned'}
            </span>
          )}

          {ticket.handler_mode !== 'human' && (
            <button
              type="button"
              disabled={updatingStatus}
              onClick={() => void handleTakeOver()}
              className="crm-btn-primary h-8"
            >
              <Headset aria-hidden="true" weight="bold" size={14} />
              <span>Take Over from AI</span>
            </button>
          )}

          <div className="relative">
            <button
              type="button"
              disabled={updatingStatus}
              onClick={() => setShowStatusMenu((prev) => !prev)}
              className="crm-btn-secondary h-8"
            >
              <span>Update Status</span>
              <CaretDown aria-hidden="true" weight="bold" size={12} />
            </button>

            {showStatusMenu && (
              <div className="absolute right-0 z-20 mt-1.5 w-52 rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                <button
                  type="button"
                  onClick={() => void handleStatusChange('in_progress')}
                  className="block w-full px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Mark In Progress
                </button>
                <button
                  type="button"
                  onClick={() => void handleStatusChange('waiting_for_partner')}
                  className="block w-full px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Waiting for Partner
                </button>
                <button
                  type="button"
                  onClick={() => void handleStatusChange('resolved')}
                  className="block w-full px-3 py-1.5 text-left text-xs font-medium text-emerald-700 hover:bg-emerald-50"
                >
                  Mark Resolved
                </button>
                {ticket.status === 'closed' || ticket.status === 'resolved' ? (
                  <button
                    type="button"
                    onClick={() => void handleStatusChange('escalated')}
                    className="block w-full px-3 py-1.5 text-left text-xs font-medium text-rose-700 hover:bg-rose-50"
                  >
                    Reopen Ticket
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleStatusChange('closed')}
                    className="block w-full px-3 py-1.5 text-left text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Close Ticket
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Ticket Summary Card */}
      <div className="crm-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-blue-700">
                {ticket.ticket_number}
              </span>
              <span className={`crm-badge ${statusCfg.cls}`}>{statusCfg.label}</span>
              <span
                className={`crm-badge capitalize ${
                  PRIORITY_BADGE[ticket.priority] || 'crm-badge-neutral'
                }`}
              >
                {ticket.priority} priority
              </span>
              {ticket.handler_mode === 'human' ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                  <Headset aria-hidden="true" weight="bold" size={12} />
                  <span>Human Agent</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  <Robot aria-hidden="true" weight="bold" size={12} />
                  <span>AI Assistant</span>
                </span>
              )}
            </div>

            <h2 className="mt-2 text-lg font-bold text-slate-900">{ticket.subject}</h2>
            <p className="mt-1 text-xs text-slate-500">
              Partner:{' '}
              <span className="font-semibold text-slate-700">
                {ticket.partner_profiles?.company_name || 'Partner Account'}
              </span>
              {ticket.partner_profiles?.email ? ` (${ticket.partner_profiles.email})` : ''}
              {' · '}Category:{' '}
              <span className="capitalize">{(ticket.category || 'general').replace(/_/g, ' ')}</span>
              {ticket.assigned_admin_email ? ` · Assigned: ${ticket.assigned_admin_email}` : ''}
            </p>
          </div>
        </div>

        {ticket.escalation_reason && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <WarningCircle aria-hidden="true" weight="fill" size={15} className="mt-0.5 shrink-0" />
            <div>
              <strong>Escalation Note:</strong> {ticket.escalation_reason}
            </div>
          </div>
        )}
      </div>

      {/* Conversation Thread */}
      <div className="crm-card p-5">
        <h2 className="crm-section-title mb-4">Conversation Thread ({messages.length})</h2>

        <div className="space-y-4 max-h-[520px] overflow-y-auto pr-1">
          {messages.map((msg) => {
            if (msg.sender_type === 'system') {
              return (
                <div key={msg.id} className="flex justify-center">
                  <div className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] text-slate-500">
                    <span className="font-semibold text-slate-600">
                      {msg.sender_name || 'System'}:
                    </span>{' '}
                    {msg.message} ·{' '}
                    {new Date(msg.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
              );
            }

            const isAgentSide = msg.sender_type === 'admin' || msg.sender_type === 'ai';
            const isExpanded = Boolean(expandedMsgIds[msg.id]);
            const isLong = msg.message.length > 420;
            const displayedText =
              isLong && !isExpanded ? `${msg.message.slice(0, 420)}...` : msg.message;
            const citationsOpen = Boolean(expandedCitations[msg.id]);

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isAgentSide ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-xl border p-3.5 text-sm shadow-2xs ${
                    msg.sender_type === 'admin'
                      ? 'border-blue-200 bg-blue-50/70 text-slate-900'
                      : msg.sender_type === 'ai'
                        ? 'border-indigo-200 bg-indigo-50/50 text-slate-900'
                        : 'border-slate-200 bg-white text-slate-900'
                  }`}
                >
                  <div className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold text-slate-600">
                    {msg.sender_type === 'admin' ? (
                      <Headset aria-hidden="true" weight="bold" size={13} className="text-blue-600" />
                    ) : msg.sender_type === 'ai' ? (
                      <Robot aria-hidden="true" weight="bold" size={13} className="text-indigo-600" />
                    ) : (
                      <UserCircle
                        aria-hidden="true"
                        weight="bold"
                        size={13}
                        className="text-emerald-600"
                      />
                    )}
                    <span>{msg.sender_name || msg.sender_type}</span>
                    <span className="font-normal text-slate-400">
                      {new Date(msg.created_at).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>

                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-800">
                    {displayedText}
                  </p>

                  {isLong && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedMsgIds((prev) => ({ ...prev, [msg.id]: !isExpanded }))
                      }
                      className="mt-1 text-[11px] font-semibold text-blue-600 hover:underline"
                    >
                      {isExpanded ? 'Show less' : 'Show more'}
                    </button>
                  )}

                  {/* Attachments */}
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {msg.attachments.map((att, idx) => (
                        <button
                          key={`${att.path}-${idx}`}
                          type="button"
                          onClick={() => void handleOpenAttachment(att.path)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-slate-50"
                        >
                          <Paperclip aria-hidden="true" size={12} />
                          <span>{att.name || 'Attachment'}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* KB Citations */}
                  {msg.citations && msg.citations.length > 0 && (
                    <div className="mt-2.5 border-t border-slate-200/70 pt-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCitations((prev) => ({
                            ...prev,
                            [msg.id]: !citationsOpen,
                          }))
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 hover:underline"
                      >
                        {citationsOpen ? (
                          <CaretDown aria-hidden="true" size={11} />
                        ) : (
                          <CaretRight aria-hidden="true" size={11} />
                        )}
                        <BookOpen aria-hidden="true" size={12} />
                        <span>KB Citations ({msg.citations.length})</span>
                      </button>
                      {citationsOpen && (
                        <ul className="mt-1.5 space-y-1 pl-4 text-[11px] text-slate-600 list-disc">
                          {msg.citations.map((cit, i) => (
                            <li key={i}>
                              {cit.source}
                              {cit.excerpt ? ` — ${cit.excerpt}` : ''}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={threadEndRef} />
        </div>

        {/* Reply Composer */}
        <form onSubmit={(e) => void handleSendReply(e)} className="mt-5 border-t border-slate-200 pt-4">
          <label className="crm-label">Reply as Digo Support</label>
          <textarea
            rows={3}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSendReply();
              }
            }}
            placeholder="Write your response to the partner... (Ctrl+Enter to send)"
            className="crm-textarea w-full"
          />
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              Sending sets mode to <strong>Human</strong> and status to{' '}
              <strong>Waiting for Partner</strong>.
            </span>
            <button
              type="submit"
              disabled={sending || !replyText.trim()}
              className="crm-btn-primary"
            >
              <PaperPlaneRight aria-hidden="true" weight="bold" size={14} />
              <span>{sending ? 'Sending...' : 'Send Reply'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default SupportTicketDetailPage;
