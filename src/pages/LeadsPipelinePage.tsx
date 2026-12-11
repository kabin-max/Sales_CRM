import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CircleNotch, Warning } from '@phosphor-icons/react';
import { crmStore } from '@/lib/crmStore';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { canViewDepartmentRecords, resolveOrgRole } from '@/lib/rbac';
import {
  LEAD_INTERESTS,
  LEAD_SOURCE_LABELS,
  LEAD_STATUS_LABELS,
  isValidLeadStatusTransition,
  type Activity,
  type ActivityType,
  type CalendarScheduleEvent,
  type CalendarViewMode,
  type Lead,
  type LeadInterest,
  type LeadNote,
  type LeadSource,
  type LeadStatus,
  type LeadTimelineItem,
  type Profile,
} from '@/types/crm';
import { buildKathmanduDateTimeIso, getKathmanduDateString } from '@/lib/formatters';
import { CreateLeadModal } from '@/components/leads/CreateLeadModal';
import { PipelineBoard } from '@/components/leads/pipeline/PipelineBoard';
import { LeadDetailPanel, type LeadDetailTab } from '@/components/leads/pipeline/LeadDetailPanel';
import { ReasonModal } from '@/components/leads/pipeline/ReasonModal';
import { ConvertConfirmModal } from '@/components/leads/pipeline/ConvertConfirmModal';
import { CalendarView } from '@/components/calendar/CalendarView';
import { CalendarFollowUpModal } from '@/components/calendar/CalendarFollowUpModal';
import {
  PipelineToolbar,
  type PipelineView,
} from '@/components/leads/pipeline/PipelineToolbar';

const validView = (value: string | null): PipelineView =>
  value === 'calendar' || value === 'list' ? value : 'board';

const validCalendarMode = (value: string | null): CalendarViewMode =>
  value === 'week' || value === 'day' ? value : 'month';

const validInterest = (value: string | null): LeadInterest | 'all' =>
  value && (LEAD_INTERESTS as string[]).includes(value) ? (value as LeadInterest) : 'all';

const validSource = (value: string | null): LeadSource | 'all' =>
  value && Object.prototype.hasOwnProperty.call(LEAD_SOURCE_LABELS, value)
    ? (value as LeadSource)
    : 'all';

export const LeadsPipelinePage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const { id: routeLeadId } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();

  const view = validView(searchParams.get('view'));
  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [interest, setInterest] = useState<LeadInterest | 'all'>(
    validInterest(searchParams.get('service'))
  );
  const [source, setSource] = useState<LeadSource | 'all'>(
    validSource(searchParams.get('source'))
  );
  const [dateFrom, setDateFrom] = useState(searchParams.get('from') || '');
  const [dateTo, setDateTo] = useState(searchParams.get('to') || '');
  const [overdueOnly, setOverdueOnly] = useState(searchParams.get('overdue') === '1');
  const [ownerId, setOwnerId] = useState(searchParams.get('owner') || 'all');

  const [columns, setColumns] = useState<
    Array<{
      status: LeadStatus;
      label: string;
      totalCount: number;
      leads: Lead[];
      nextCursor: number | null;
    }>
  >([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [calendarEvents, setCalendarEvents] = useState<CalendarScheduleEvent[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarDate, setCalendarDate] = useState<string | null>(null);
  const [calendarMode, setCalendarMode] = useState<CalendarViewMode>(
    validCalendarMode(searchParams.get('cal'))
  );
  const [detail, setDetail] = useState<{
    lead: Lead;
    followUps: Activity[];
    notes: LeadNote[];
    activities: LeadTimelineItem[];
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [convertTarget, setConvertTarget] = useState<Lead | null>(null);
  const [denyTarget, setDenyTarget] = useState<Lead | null>(null);
  const [reopenTarget, setReopenTarget] = useState<Lead | null>(null);
  const [convertFollowUpCount, setConvertFollowUpCount] = useState(0);
  const [detailTab, setDetailTab] = useState<LeadDetailTab>('overview');
  const orgRole = resolveOrgRole(profile);
  const isAdmin = orgRole === 'admin';
  const canViewTeam = canViewDepartmentRecords(profile, 'sales') && !isAdmin;
  const canSeeOwnerFilter = isAdmin || canViewDepartmentRecords(profile, 'sales');
  // Admin has read-only access to the pipeline board.
  const readOnly = isAdmin;

  const syncUrl = useCallback(
    (overrides: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams);
      for (const [key, value] of Object.entries(overrides)) {
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const [boardResult, profilesData] = await Promise.all([
        crmStore.listLeadBoard({
          search: search.trim() || undefined,
          interest,
          source,
          ownerId: ownerId !== 'all' ? ownerId : undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          overdueOnly,
        }),
        crmStore.getProfiles(),
      ]);
      setColumns(boardResult.columns);
      setProfiles(profilesData);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Failed to load pipeline');
    } finally {
      setLoading(false);
    }
  }, [search, interest, source, ownerId, dateFrom, dateTo, overdueOnly]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const profilesById = useMemo(
    () => new Map(profiles.map((item) => [item.id, item])),
    [profiles]
  );

  const overdueLeadIds = useMemo(() => {
    const today = getKathmanduDateString();
    const ids = new Set<string>();
    for (const column of columns) {
      for (const lead of column.leads) {
        if (
          lead.status !== 'converted' &&
          lead.status !== 'disqualified' &&
          lead.followup_date &&
          lead.followup_date.slice(0, 10) < today
        ) {
          ids.add(lead.id);
        }
      }
    }
    return ids;
  }, [columns]);

  const owners = useMemo(() => {
    if (!canSeeOwnerFilter) return [];
    return profiles
      .filter(
        (item) =>
          item.status === 'active' &&
          (item.department_code === 'sales' || item.role === 'sales')
      )
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
  }, [profiles, canSeeOwnerFilter]);
  const handleCardClick = (lead: Lead) => {
    const query = searchParams.toString();
    setDetailTab('overview');
    navigate(`/leads/pipeline/${lead.id}${query ? `?${query}` : ''}`);
  };

  const handleLoadMore = async (status: LeadStatus) => {
    const column = columns.find((item) => item.status === status);
    if (!column || column.nextCursor === null) return;
    try {
      const result = await crmStore.listLeadBoard({
        search: search.trim() || undefined,
        interest,
        source,
        ownerId: ownerId !== 'all' ? ownerId : undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        overdueOnly,
        cursorByStatus: { [status]: column.nextCursor },
      });
      const next = result.columns.find((item) => item.status === status);
      if (!next) return;
      setColumns((prev) =>
        prev.map((item) =>
          item.status === status
            ? {
                ...item,
                leads: [...item.leads, ...next.leads],
                nextCursor: next.nextCursor,
              }
            : item
        )
      );
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to load more leads', 'error');
    }
  };

  const handleMoveCard = (leadId: string, toStatus: LeadStatus) => {
    if (readOnly) return;
    const lead = columns.flatMap((column) => column.leads).find((item) => item.id === leadId);
    if (!lead) return;

    if (toStatus === 'converted') {
      openConvert(lead);
      return;
    }
    if (toStatus === 'disqualified') {
      setDenyTarget(lead);
      return;
    }
    if (lead.status === 'disqualified') {
      setReopenTarget(lead);
      return;
    }
    if (!isValidLeadStatusTransition(lead.status, toStatus)) {
      showToast(
        `Cannot move from ${LEAD_STATUS_LABELS[lead.status]} to ${LEAD_STATUS_LABELS[toStatus]}.`,
        'error'
      );
      return;
    }

    // Optimistic update; roll back on failure.
    const snapshot = columns;
    setColumns((prev) =>
      prev.map((column) => {
        if (column.status === lead.status) {
          return {
            ...column,
            leads: column.leads.filter((item) => item.id !== leadId),
            totalCount: Math.max(0, column.totalCount - 1),
          };
        }
        if (column.status === toStatus) {
          return {
            ...column,
            leads: [...column.leads, { ...lead, status: toStatus }],
            totalCount: column.totalCount + 1,
          };
        }
        return column;
      })
    );

    crmStore
      .transitionLeadStatus(leadId, toStatus)
      .then(() => loadData())
      .catch((error) => {
        setColumns(snapshot);
        showToast(
          error instanceof Error ? error.message : 'Failed to move lead',
          'error'
        );
      });
  };

  const openConvert = (lead: Lead) => {
    if (readOnly) return;
    if (lead.status === 'converted') {
      showToast('This lead is already onboarded.', 'info');
      return;
    }
    if (lead.status === 'disqualified') {
      showToast('Reopen the lead before converting it.', 'info');
      return;
    }
    setConvertFollowUpCount(
      (detail?.followUps || []).filter(
        (activity) =>
          activity.lead_id === lead.id && activity.is_task && !activity.completed_at
      ).length
    );
    setConvertTarget(lead);
  };

  const handleConvert = async (input: { dealTitle: string; dealValueNpr: number }) => {
    if (!convertTarget) return;
    const result = await crmStore.convertLead(convertTarget.id, {
      dealTitle: input.dealTitle || undefined,
      // 0 is a valid value; the dialog already rejects blank/negative input.
      dealValueNpr: input.dealValueNpr,
      currency: 'NPR',
    });
    showToast(
      result.alreadyConverted
        ? `"${result.client.company_name}" was already converted.`
        : `Converted "${result.client.company_name}" to client.`,
      'success'
    );
    setConvertTarget(null);
    closeDetail();
    await Promise.all([loadData(), loadCalendar()]);
  };

  const handleDeny = async (reason: string) => {
    if (!denyTarget) return;
    await crmStore.denyLead(denyTarget.id, reason);
    setDenyTarget(null);
    closeDetail();
    await Promise.all([loadData(), loadCalendar()]);
    showToast('Lead marked Not Interested.', 'success');
  };

  const handleReopen = async (reason: string) => {
    if (!reopenTarget) return;
    await crmStore.reopenLead(reopenTarget.id, reason);
    setReopenTarget(null);
    closeDetail();
    await Promise.all([loadData(), loadCalendar()]);
    showToast('Lead reopened.', 'success');
  };

  const reloadDetail = useCallback(async () => {
    if (!routeLeadId) {
      setDetail(null);
      return;
    }
    try {
      setDetailLoading(true);
      const [lead, followUps, notes, activities] = await Promise.all([
        crmStore.getLeadForActor(routeLeadId),
        crmStore.listLeadFollowUps(routeLeadId),
        crmStore.listLeadNotes(routeLeadId),
        crmStore.listLeadActivities(routeLeadId),
      ]);
      if (!lead) {
        setDetail(null);
        return;
      }
      setDetail({ lead, followUps, notes, activities });
    } catch {
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, [routeLeadId]);

  useEffect(() => {
    reloadDetail();
  }, [reloadDetail]);

  const closeDetail = () => {
    const query = searchParams.toString();
    navigate(`/leads/pipeline${query ? `?${query}` : ''}`);
  };

  const handleSaveLead = async (patch: Partial<Lead>) => {
    if (!routeLeadId) return;
    await crmStore.updateLead(routeLeadId, patch);
    await Promise.all([loadData(), reloadDetail()]);
  };

  const handleAddNote = async (body: string) => {
    if (!routeLeadId) return;
    await crmStore.addLeadNote(routeLeadId, body);
    await reloadDetail();
  };

  const handleDeleteNote = async (noteId: string) => {
    await crmStore.deleteLeadNote(noteId);
    await reloadDetail();
  };

  const handleScheduleFollowUp = async (input: {
    dueAt: string;
    type: ActivityType;
    notes: string;
  }) => {
    if (!routeLeadId) return;
    const [datePart, timePart = '10:00'] = input.dueAt.split('T');
    await crmStore.scheduleFollowUp({
      leadId: routeLeadId,
      type: input.type,
      notes: input.notes,
      dueAt: buildKathmanduDateTimeIso(datePart, timePart.slice(0, 5)),
    });
    await Promise.all([loadData(), reloadDetail()]);
  };

  const handleCompleteFollowUp = async (
    activityId: string,
    input: { outcome?: string; next?: { dueAt: string; type: ActivityType; notes: string } }
  ) => {
    let next = input.next;
    if (next) {
      const [datePart, timePart = '10:00'] = next.dueAt.split('T');
      next = { ...next, dueAt: buildKathmanduDateTimeIso(datePart, timePart.slice(0, 5)) };
    }
    await crmStore.completeLeadFollowUp(activityId, { ...input, next });
    await Promise.all([loadData(), reloadDetail()]);
  };

  const handleReassign = async (newOwnerId: string) => {
    if (!routeLeadId) return;
    await crmStore.reassignLeadOwner(routeLeadId, newOwnerId);
    await Promise.all([loadData(), reloadDetail()]);
  };

  const loadCalendar = useCallback(async () => {
    try {
      setCalendarLoading(true);
      const events = await crmStore.getLeadCalendar({
        ownerId: ownerId !== 'all' ? ownerId : undefined,
        search: search.trim() || undefined,
        interest,
        source,
        overdueOnly,
      });
      setCalendarEvents(events);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Failed to load calendar',
        'error'
      );
    } finally {
      setCalendarLoading(false);
    }
  }, [ownerId, search, interest, source, overdueOnly, showToast]);

  useEffect(() => {
    if (view === 'calendar') loadCalendar();
  }, [view, loadCalendar]);

  const handleCalendarEventClick = (event: CalendarScheduleEvent) => {
    const leadId =
      event.leadId ??
      (event.id.startsWith('lead:') ? event.recordId : null);
    if (!leadId) {
      showToast('This event is not linked to a lead.', 'info');
      return;
    }
    const query = searchParams.toString();
    setDetailTab('followups');
    navigate(`/leads/pipeline/${leadId}${query ? `?${query}` : ''}`);
  };

  const handleCalendarDrop = async (eventId: string, newDate: string) => {
    try {
      const [kind, recordId] = eventId.split(':');
      if (kind === 'task') {
        await crmStore.rescheduleActivity(recordId, buildKathmanduDateTimeIso(newDate, '10:00'));
      } else if (kind === 'lead') {
        await crmStore.updateCalendarEvent({
          eventId,
          status: 'postponed',
          description: `Rescheduled to ${newDate}`,
          postponedDate: newDate,
        });
      } else {
        showToast('Deals are rescheduled from the Deals page.', 'info');
        return;
      }
      showToast('Event rescheduled', 'success');
      await Promise.all([loadCalendar(), loadData(), reloadDetail()]);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Failed to reschedule event',
        'error'
      );
    }
  };

  const handleCalendarCreate = (date: string) => {
    setCalendarDate(date);
  };

  const submitCalendarFollowUp = async (input: {
    leadId: string;
    dueAt: string;
    type: ActivityType;
    notes: string;
  }) => {
    const [datePart, timePart = '10:00'] = input.dueAt.split('T');
    await crmStore.scheduleFollowUp({
      leadId: input.leadId,
      type: input.type,
      notes: input.notes,
      dueAt: buildKathmanduDateTimeIso(datePart, timePart.slice(0, 5)),
    });
    setCalendarDate(null);
    showToast('Follow-up scheduled', 'success');
    await Promise.all([loadCalendar(), loadData()]);
  };

  const calendarLeadOptions = useMemo(
    () => columns.flatMap((column) => column.leads),
    [columns]
  );

  return (
    <div className="space-y-4 px-4 py-4 sm:px-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Lead Pipeline</h1>
          <p className="text-xs text-slate-500">
            {canViewTeam
              ? 'Your Sales team pipeline'
              : isAdmin
                ? 'All Sales leads (read-only)'
                : 'Your leads'}
          </p>
        </div>
      </div>

      <PipelineToolbar
        view={view}
        onViewChange={(nextView) => syncUrl({ view: nextView === 'board' ? null : nextView })}
        search={search}
        onSearchChange={(value) => {
          setSearch(value);
          syncUrl({ search: value || null });
        }}
        interest={interest}
        onInterestChange={(value) => {
          setInterest(value);
          syncUrl({ service: value === 'all' ? null : value });
        }}
        source={source}
        onSourceChange={(value) => {
          setSource(value);
          syncUrl({ source: value === 'all' ? null : value });
        }}
        dateFrom={dateFrom}
        dateTo={dateTo}
        onDateFromChange={(value) => {
          setDateFrom(value);
          syncUrl({ from: value || null });
        }}
        onDateToChange={(value) => {
          setDateTo(value);
          syncUrl({ to: value || null });
        }}
        overdueOnly={overdueOnly}
        onOverdueOnlyChange={(value) => {
          setOverdueOnly(value);
          syncUrl({ overdue: value ? '1' : null });
        }}
        ownerId={ownerId}
        onOwnerChange={(value) => {
          setOwnerId(value);
          syncUrl({ owner: value === 'all' ? null : value });
        }}
        showOwnerFilter={canSeeOwnerFilter}
        owners={owners}
        onAddLead={() => setIsCreateOpen(true)}
        onRefresh={loadData}
        readOnly={readOnly}
      />

      {loading && (
        <div className="flex items-center justify-center py-20 text-slate-500">
          <CircleNotch size={22} className="animate-spin mr-2" />
          Loading pipelineâ€¦
        </div>
      )}

      {!loading && loadError && (
        <div className="crm-card p-6 text-center">
          <Warning size={24} className="mx-auto text-rose-500 mb-2" />
          <p className="text-sm text-slate-700">{loadError}</p>
          <button type="button" className="crm-btn-secondary mt-3 text-xs" onClick={loadData}>
            Retry
          </button>
        </div>
      )}

      {!loading && !loadError && view === 'board' && (
        <PipelineBoard
          columns={columns}
          profilesById={profilesById}
          overdueLeadIds={overdueLeadIds}
          readOnly={readOnly}
          onCardClick={handleCardClick}
          onLoadMore={handleLoadMore}
          onMoveCard={handleMoveCard}
        />
      )}
      {!loading && !loadError && view === 'calendar' && (
        <div className="space-y-3">
          {calendarLoading ? (
            <div className="flex items-center justify-center py-20 text-slate-500">
              <CircleNotch size={22} className="animate-spin mr-2" />
              Loading calendar…
            </div>
          ) : (
            <CalendarView
              events={calendarEvents}
              todayKey={getKathmanduDateString()}
              focusDate={dateFrom || undefined}
              mode={calendarMode}
              onModeChange={(mode) => {
                setCalendarMode(mode);
                syncUrl({ cal: mode === 'month' ? null : mode });
              }}
              onEventClick={handleCalendarEventClick}
              onEventDrop={handleCalendarDrop}
              onCreateOnDate={handleCalendarCreate}
              readOnly={readOnly}
            />
          )}
        </div>
      )}

      {!loading && !loadError && view === 'list' && (
        <div className="crm-card p-4">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200">
                <th className="py-2">Lead</th>
                <th className="py-2">Company</th>
                <th className="py-2">Status</th>
                <th className="py-2">Owner</th>
                <th className="py-2">Follow-up</th>
              </tr>
            </thead>
            <tbody>
              {columns.flatMap((column) => column.leads).map((lead) => (
                <tr
                  key={lead.id}
                  className="border-b border-slate-100 hover:bg-slate-50 cursor-pointer"
                  onClick={() => handleCardClick(lead)}
                >
                  <td className="py-2 font-medium text-slate-800">{lead.name}</td>
                  <td className="py-2 text-slate-600">{lead.company_name}</td>
                  <td className="py-2">{LEAD_STATUS_LABELS[lead.status]}</td>
                  <td className="py-2 text-slate-600">
                    {profilesById.get(lead.owner_id)?.full_name || 'â€”'}
                  </td>
                  <td className="py-2 text-slate-600">
                    {lead.followup_date?.slice(0, 10) || 'â€”'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {detailLoading && routeLeadId && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/30">
          <div className="w-full max-w-2xl bg-white h-full shadow-xl p-6 flex items-center justify-center text-slate-500 text-sm">
            <CircleNotch size={20} className="animate-spin mr-2" />
            Loading lead…
          </div>
        </div>
      )}

      {detail && (
        <LeadDetailPanel
          lead={detail.lead}
          profiles={owners}
          profilesById={profilesById}
          followUps={detail.followUps}
          notes={detail.notes}
          activities={detail.activities}
          currentActorId={profile?.id}
          readOnly={readOnly}
          canReassign={canSeeOwnerFilter && !readOnly}
          onClose={closeDetail}
          onSave={handleSaveLead}
          onAddNote={handleAddNote}
          onDeleteNote={handleDeleteNote}
          onScheduleFollowUp={handleScheduleFollowUp}
          onCompleteFollowUp={handleCompleteFollowUp}
          onReassign={handleReassign}
          onConvert={() => openConvert(detail.lead)}
          onDeny={() => setDenyTarget(detail.lead)}
          onReopen={() => setReopenTarget(detail.lead)}
        />
      )}

      <CreateLeadModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onCreated={async (lead) => {
          setIsCreateOpen(false);
          await loadData();
          if (lead) {
            // Open the new lead directly on the Follow-ups tab so the employee
            // can immediately schedule the next step.
            setDetailTab('followups');
            const query = searchParams.toString();
            navigate(`/leads/pipeline/${lead.id}${query ? `?${query}` : ''}`);
          }
        }}
      />

      <CalendarFollowUpModal
        isOpen={Boolean(calendarDate)}
        date={calendarDate || getKathmanduDateString()}
        leads={calendarLeadOptions}
        onClose={() => setCalendarDate(null)}
        onSubmit={submitCalendarFollowUp}
      />

      <ConvertConfirmModal
        isOpen={Boolean(convertTarget)}
        lead={convertTarget}
        openFollowUpCount={convertFollowUpCount}
        onClose={() => setConvertTarget(null)}
        onConfirm={handleConvert}
      />

      <ReasonModal
        isOpen={Boolean(denyTarget)}
        title="Mark lead Not Interested"
        description={
          denyTarget
            ? `This will move ${denyTarget.name} (${denyTarget.company_name}) to Not Interested.`
            : undefined
        }
        placeholder="Why is this lead not interested?"
        confirmLabel="Mark Not Interested"
        tone="danger"
        onClose={() => setDenyTarget(null)}
        onConfirm={handleDeny}
      />

      <ReasonModal
        isOpen={Boolean(reopenTarget)}
        title="Reopen lead"
        description={
          reopenTarget
            ? `This will move ${reopenTarget.name} back to New. The reason is logged in the timeline.`
            : undefined
        }
        placeholder="Why are you reopening this lead?"
        confirmLabel="Reopen lead"
        onClose={() => setReopenTarget(null)}
        onConfirm={handleReopen}
      />
    </div>
  );
};

export default LeadsPipelinePage;
