import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowCounterClockwise,
  ArrowsLeftRight,
  CheckCircle,
  ClockCountdown,
  MagnifyingGlass,
  Prohibit,
  SignOut,
  Warning,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  HANDOVER_CATEGORY_LABELS,
  HANDOVER_CATEGORY_ORDER,
  employeeName,
  handoverService,
  isLeaving,
  itemKey,
  manageableEmployees,
  receiversFor,
  type HandoverCategory,
  type HandoverInventoryItem,
} from '../../lib/handover/handoverService';
import { departmentDisplayName, resolveDepartmentCode } from '../../lib/rbac';
import type { EmployeeHandover, HandoverItemKind, Profile } from '../../types/crm';

type Tab = 'handover' | 'history';

const KIND_LABELS: Record<HandoverItemKind, string> = {
  client: 'clients',
  deal: 'deals',
  lead: 'leads',
  activity: 'meetings/tasks',
  intro_task: 'intro drafts',
  project: 'projects',
  dm_task: 'project tasks',
  content: 'content items',
  ticket: 'tickets',
};

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong.';
}

function formatDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function timeLeft(deadline: string): string | null {
  const ms = new Date(deadline).getTime() - Date.now();
  if (ms <= 0) return null;
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  return hours > 0 ? `${hours}h ${minutes}m left` : `${minutes}m left`;
}

function statusBadge(p: Profile): { label: string; className: string } {
  if (p.status === 'deactivated') return { label: 'Inactive', className: 'crm-badge crm-badge-rose' };
  if (isLeaving(p)) return { label: 'Leaving', className: 'crm-badge crm-badge-amber' };
  if (p.status === 'invited') return { label: 'Invited', className: 'crm-badge crm-badge-blue' };
  return { label: 'Active', className: 'crm-badge crm-badge-emerald' };
}

function countsText(counts: EmployeeHandover['counts']): string {
  return (Object.entries(counts) as Array<[HandoverItemKind, number]>)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => `${n} ${KIND_LABELS[kind] ?? kind}`)
    .join(', ');
}

// ---------------------------------------------------------------------------
// Receiver picker
// ---------------------------------------------------------------------------

const ReceiverSelect: React.FC<{
  value: string;
  receivers: Profile[];
  onChange: (id: string) => void;
  placeholder?: string;
  ariaLabel: string;
}> = ({ value, receivers, onChange, placeholder = 'Keep with employee', ariaLabel }) => (
  <select
    className="crm-select h-8 min-w-[12rem] text-xs"
    value={value}
    aria-label={ariaLabel}
    onChange={(e) => onChange(e.target.value)}
  >
    <option value="">{placeholder}</option>
    {receivers.map((r) => (
      <option key={r.id} value={r.id}>
        {employeeName(r)}
        {r.status === 'invited' ? ' (new, invited)' : ''}
      </option>
    ))}
  </select>
);

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export const EmployeeHandoverPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(searchParams.get('tab') === 'history' ? 'history' : 'handover');

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(true);
  const [search, setSearch] = useState('');
  const selectedId = searchParams.get('employee') || '';

  const [items, setItems] = useState<HandoverInventoryItem[]>([]);
  const [history, setHistory] = useState({ notes: 0, communications: 0 });
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [bulkReceiver, setBulkReceiver] = useState('');
  const [draftIntro, setDraftIntro] = useState(true);
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leavingNote, setLeavingNote] = useState('');
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [acceptUnassigned, setAcceptUnassigned] = useState(false);

  const [handovers, setHandovers] = useState<EmployeeHandover[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const actor = profile as Profile | null;

  const loadProfiles = useCallback(async () => {
    setLoadingProfiles(true);
    try {
      setProfiles(await handoverService.loadProfiles());
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setLoadingProfiles(false);
    }
  }, [showToast]);

  const loadHistory = useCallback(async () => {
    if (!actor) return;
    setLoadingHistory(true);
    try {
      setHandovers(await handoverService.list(actor));
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setLoadingHistory(false);
    }
  }, [actor, showToast]);

  useEffect(() => {
    loadProfiles();
    loadHistory();
  }, [loadProfiles, loadHistory]);

  const employees = useMemo(() => (actor ? manageableEmployees(actor, profiles) : []), [actor, profiles]);
  const nameById = useMemo(() => new Map(profiles.map((p) => [p.id, employeeName(p)])), [profiles]);
  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? employees.filter((p) => `${employeeName(p)} ${p.email} ${p.job_title ?? ''}`.toLowerCase().includes(q))
      : employees;
    // Leaving first, then active, then inactive.
    const rank = (p: Profile) => (isLeaving(p) ? 0 : p.status === 'deactivated' ? 2 : 1);
    return [...list].sort((a, b) => rank(a) - rank(b) || employeeName(a).localeCompare(employeeName(b)));
  }, [employees, search]);

  const selected = useMemo(() => employees.find((p) => p.id === selectedId) ?? null, [employees, selectedId]);
  const receivers = useMemo(() => (selected ? receiversFor(selected, profiles) : []), [selected, profiles]);
  // Marketing projects and support tickets can only go to people who have signed in (active).
  const activeReceivers = useMemo(() => receivers.filter((r) => r.status === 'active'), [receivers]);
  const receiversForItem = (item: HandoverInventoryItem) => (item.source === 'crm' ? receivers : activeReceivers);
  const canReceive = (item: HandoverInventoryItem, receiverId: string) =>
    receiversForItem(item).some((r) => r.id === receiverId);

  const loadSummary = useCallback(async () => {
    if (!actor || !selected) return;
    setLoadingSummary(true);
    try {
      const summary = await handoverService.getSummary(actor, selected);
      setItems(summary.items);
      setHistory(summary.history);
      setWarnings(summary.warnings);
      setAssignments({});
      setBulkReceiver('');
    } catch (err) {
      setItems([]);
      showToast(errorText(err), 'error');
    } finally {
      setLoadingSummary(false);
    }
  }, [actor, selected, showToast]);

  useEffect(() => {
    setConfirming(false);
    setDeactivateOpen(false);
    setAcceptUnassigned(false);
    setReason('');
    setLeavingNote(selected?.leaving_note ?? '');
    if (selected) loadSummary();
    else setItems([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const selectEmployee = (id: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('employee', id);
    next.delete('tab');
    setSearchParams(next, { replace: true });
    setTab('handover');
  };

  const switchTab = (next: Tab) => {
    setTab(next);
    const params = new URLSearchParams(searchParams);
    if (next === 'history') params.set('tab', 'history');
    else params.delete('tab');
    setSearchParams(params, { replace: true });
    if (next === 'history') loadHistory();
  };

  const grouped = useMemo(() => {
    const map = new Map<HandoverCategory, HandoverInventoryItem[]>();
    for (const item of items) {
      const list = map.get(item.category) ?? [];
      list.push(item);
      map.set(item.category, list);
    }
    return HANDOVER_CATEGORY_ORDER.filter((c) => map.has(c)).map((c) => ({ category: c, items: map.get(c)! }));
  }, [items]);

  const assignedCount = items.filter((i) => assignments[itemKey(i)]).length;
  const unassignedCount = items.length - assignedCount;

  /** Assign one item; a client or lead takes its related open work along. */
  const assign = (item: HandoverInventoryItem, receiverId: string) => {
    setAssignments((prev) => {
      const next = { ...prev, [itemKey(item)]: receiverId };
      if (item.kind === 'client' || item.kind === 'lead' || item.kind === 'project') {
        const previous = prev[itemKey(item)] ?? '';
        for (const child of items) {
          if (child.parent_id !== item.record_id) continue;
          const key = itemKey(child);
          if ((prev[key] ?? '') !== previous) continue;
          if (!receiverId) delete next[key];
          else if (canReceive(child, receiverId)) next[key] = receiverId;
        }
      }
      if (!receiverId) delete next[itemKey(item)];
      return next;
    });
  };

  const assignMany = (list: HandoverInventoryItem[], receiverId: string) => {
    setAssignments((prev) => {
      const next = { ...prev };
      for (const item of list) {
        if (!receiverId) delete next[itemKey(item)];
        else if (canReceive(item, receiverId)) next[itemKey(item)] = receiverId;
      }
      return next;
    });
  };

  const byReceiver = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      const to = assignments[itemKey(item)];
      if (to) map.set(to, (map.get(to) ?? 0) + 1);
    }
    return [...map.entries()];
  }, [items, assignments]);

  const runHandover = async () => {
    if (!actor || !selected) return;
    setBusy(true);
    try {
      const result = await handoverService.execute(actor, {
        employee: selected,
        items,
        assignments,
        profiles,
        reason: reason.trim() || `Handover of ${employeeName(selected)}'s work`,
        draftClientIntro: draftIntro,
      });
      const moved = result.items.filter((i) => i.kind !== 'intro_task').length;
      showToast(`Handed over ${moved} item${moved === 1 ? '' : 's'}. You can undo this for 24 hours.`, 'success');
      setConfirming(false);
      await Promise.all([loadSummary(), loadHistory()]);
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleLeaving = async () => {
    if (!actor || !selected) return;
    setBusy(true);
    try {
      const leaving = !isLeaving(selected);
      await handoverService.setLeaving(actor, selected, leaving, leavingNote);
      showToast(leaving ? `${employeeName(selected)} is marked as leaving.` : 'Leaving mark removed.', 'success');
      await loadProfiles();
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const deactivate = async () => {
    if (!actor || !selected) return;
    setBusy(true);
    try {
      await handoverService.deactivate(actor, selected, unassignedCount > 0 && acceptUnassigned);
      showToast(`${employeeName(selected)} can no longer sign in. Their data is kept.`, 'success');
      setDeactivateOpen(false);
      await loadProfiles();
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const undo = async (h: EmployeeHandover) => {
    if (!actor) return;
    if (!window.confirm(`Undo the handover of ${h.from_user_name || 'this employee'}'s work? Records the new owner has already changed stay where they are.`)) {
      return;
    }
    setBusy(true);
    try {
      const notes = await handoverService.undo(actor, h, profiles);
      showToast(notes.length ? `Handover undone. ${notes.join(' ')}` : 'Handover undone.', notes.length ? 'info' : 'success');
      await Promise.all([loadProfiles(), loadHistory()]);
      if (selected && selected.id === h.from_user_id) await loadSummary();
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!actor) return null;
  const isAdmin = resolveDepartmentCode(actor) === 'admin';

  return (
    <div className="crm-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-slate-500">
          Move a departing employee&apos;s clients, leads, meetings, follow-ups, projects and tickets to the rest of the
          {isAdmin ? ' team' : ` ${departmentDisplayName(resolveDepartmentCode(actor))} team`}. Nothing is deleted.
        </p>
        <div className="flex shrink-0 items-center gap-1.5" role="tablist">
          {(['handover', 'history'] as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => switchTab(t)}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === t ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t === 'handover' ? 'Hand over work' : 'History'}
            </button>
          ))}
        </div>
      </div>

      {tab === 'history' ? (
        <HistoryTable
          handovers={handovers}
          loading={loadingHistory}
          nameById={nameById}
          expandedId={expandedId}
          onToggle={(id) => setExpandedId((cur) => (cur === id ? null : id))}
          onUndo={undo}
          busy={busy}
          canUndo={(h) => employees.some((p) => p.id === h.from_user_id)}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
          {/* Employee list */}
          <div className="crm-card p-3">
            <label className="relative block">
              <span className="sr-only">Search employees</span>
              <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                className="crm-input h-8 pl-8 text-xs"
                placeholder="Search your team"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <div className="mt-2 max-h-[60vh] space-y-1 overflow-y-auto">
              {loadingProfiles ? (
                <p className="p-2 text-xs text-slate-500">Loading team…</p>
              ) : filteredEmployees.length === 0 ? (
                <p className="p-2 text-xs text-slate-500">No employees you can hand over.</p>
              ) : (
                filteredEmployees.map((p) => {
                  const badge = statusBadge(p);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => selectEmployee(p.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                        p.id === selectedId ? 'bg-slate-900 text-white' : 'hover:bg-slate-50'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-semibold">{employeeName(p)}</span>
                        <span className={`block truncate text-[11px] ${p.id === selectedId ? 'text-slate-300' : 'text-slate-500'}`}>
                          {isAdmin ? `${departmentDisplayName(resolveDepartmentCode(p))} · ` : ''}
                          {p.job_title || p.email}
                        </span>
                      </span>
                      <span className={badge.className}>{badge.label}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Handover panel */}
          <div className="space-y-4">
            {!selected ? (
              <div className="crm-card crm-empty p-8 text-sm text-slate-500">
                Choose an employee to see everything they own and hand it over.
              </div>
            ) : (
              <>
                <div className="crm-card p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold text-slate-900">{employeeName(selected)}</h3>
                        <span className={statusBadge(selected).className}>{statusBadge(selected).label}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {selected.job_title || 'Employee'} · {departmentDisplayName(resolveDepartmentCode(selected))} · {selected.email}
                      </p>
                      {isLeaving(selected) && (
                        <p className="mt-1 text-xs text-amber-700">
                          Marked as leaving on {formatDate(selected.leaving_marked_at)}
                          {selected.leaving_note ? ` — ${selected.leaving_note}` : ''}
                        </p>
                      )}
                    </div>
                    {selected.status !== 'deactivated' && (
                      <div className="flex flex-wrap items-center gap-2">
                        {!isLeaving(selected) && (
                          <input
                            className="crm-input h-8 w-48 text-xs"
                            placeholder="Note, e.g. last day 31 Dec"
                            value={leavingNote}
                            onChange={(e) => setLeavingNote(e.target.value)}
                            aria-label="Leaving note"
                          />
                        )}
                        <button type="button" className="crm-btn-secondary h-8 text-xs" onClick={toggleLeaving} disabled={busy}>
                          <SignOut size={14} />
                          <span>{isLeaving(selected) ? 'Not leaving' : 'Mark as leaving'}</span>
                        </button>
                        <button
                          type="button"
                          className="crm-btn-danger h-8 text-xs"
                          onClick={() => {
                            setAcceptUnassigned(false);
                            setDeactivateOpen(true);
                          }}
                          disabled={busy || loadingSummary}
                        >
                          <Prohibit size={14} />
                          <span>Deactivate</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Counts */}
                  <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {HANDOVER_CATEGORY_ORDER.filter((c) => grouped.some((g) => g.category === c)).map((c) => {
                      const g = grouped.find((x) => x.category === c)!;
                      const done = g.items.filter((i) => assignments[itemKey(i)]).length;
                      return (
                        <div key={c} className="rounded-lg border border-slate-200 px-3 py-2">
                          <div className="text-[11px] font-medium text-slate-500">{HANDOVER_CATEGORY_LABELS[c]}</div>
                          <div className="text-base font-bold tabular-nums text-slate-900">{g.items.length}</div>
                          <div className="text-[10px] text-slate-400">{done} assigned</div>
                        </div>
                      );
                    })}
                  </div>
                  {loadingSummary ? (
                    <p className="mt-3 text-xs text-slate-500">Loading their work…</p>
                  ) : items.length === 0 ? (
                    <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-700">
                      <CheckCircle size={14} weight="fill" /> Nothing open is assigned to {employeeName(selected)}.
                    </p>
                  ) : null}
                  {(history.notes > 0 || history.communications > 0) && (
                    <p className="mt-3 text-xs text-slate-500">
                      {history.notes} note{history.notes === 1 ? '' : 's'} and {history.communications} past call
                      {history.communications === 1 ? '' : 's'}, emails and meetings on these clients and leads move
                      with them and keep showing {employeeName(selected)} as the author.
                    </p>
                  )}
                  {warnings.map((w) => (
                    <p key={w} className="mt-2 flex items-center gap-1.5 text-xs text-amber-700">
                      <Warning size={14} /> {w}
                    </p>
                  ))}
                </div>

                {items.length > 0 && (
                  <>
                    <div className="crm-card flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-xs font-semibold text-slate-800">Give everything to one person</p>
                        <p className="text-[11px] text-slate-500">
                          Or choose a receiver per item below to split the work. Invited employees can receive Sales
                          records; projects and tickets need someone who has already signed in.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <ReceiverSelect
                          value={bulkReceiver}
                          receivers={receivers}
                          onChange={setBulkReceiver}
                          placeholder="Choose a team member"
                          ariaLabel="Receiver for all items"
                        />
                        <button
                          type="button"
                          className="crm-btn-secondary h-8 text-xs"
                          disabled={!bulkReceiver}
                          onClick={() => assignMany(items, bulkReceiver)}
                        >
                          Assign all
                        </button>
                      </div>
                    </div>
                    {receivers.length === 0 && (
                      <p className="flex items-center gap-1.5 text-xs text-amber-700">
                        <Warning size={14} /> There is no other active member in this team to receive the work. Invite the new
                        employee first; invited employees can receive work before they sign in.
                      </p>
                    )}

                    {grouped.map((g) => (
                      <div key={g.category} className="crm-card overflow-hidden">
                        <div className="flex flex-col gap-2 border-b border-slate-100 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                          <h4 className="text-xs font-bold text-slate-800">
                            {HANDOVER_CATEGORY_LABELS[g.category]} <span className="text-slate-400">({g.items.length})</span>
                          </h4>
                          <ReceiverSelect
                            value=""
                            receivers={g.items[0]?.source === 'crm' ? receivers : activeReceivers}
                            onChange={(id) => assignMany(g.items, id)}
                            placeholder="Assign this group to…"
                            ariaLabel={`Receiver for all ${HANDOVER_CATEGORY_LABELS[g.category]}`}
                          />
                        </div>
                        <ul className="divide-y divide-slate-100">
                          {g.items.map((item) => (
                            <li key={itemKey(item)} className="flex flex-col gap-2 px-4 py-2 sm:flex-row sm:items-center sm:justify-between">
                              <div className="min-w-0">
                                <p className="truncate text-xs font-medium text-slate-800">{item.label}</p>
                                <p className="truncate text-[11px] text-slate-500">
                                  {[item.detail, item.due_at ? `Due ${formatDate(item.due_at)}` : null].filter(Boolean).join(' · ')}
                                </p>
                              </div>
                              <ReceiverSelect
                                value={assignments[itemKey(item)] ?? ''}
                                receivers={receiversForItem(item)}
                                onChange={(id) => assign(item, id)}
                                ariaLabel={`Receiver for ${item.label}`}
                              />
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}

                    <div className="crm-card space-y-3 p-4">
                      {items.some((i) => i.kind === 'client') && (
                        <label className="flex items-start gap-2 text-xs text-slate-700">
                          <input type="checkbox" checked={draftIntro} onChange={(e) => setDraftIntro(e.target.checked)} className="mt-0.5" />
                          <span>
                            Draft an introduction for each client: the new owner gets a task with a ready-to-send message
                            introducing them as the new point of contact. Nothing is sent automatically.
                          </span>
                        </label>
                      )}
                      <label className="block">
                        <span className="crm-label">Reason (shown in the handover history)</span>
                        <input
                          className="crm-input mt-1 h-8 text-xs"
                          placeholder={`Handover of ${employeeName(selected)}'s work`}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                        />
                      </label>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-xs text-slate-500">
                          {assignedCount} of {items.length} item{items.length === 1 ? '' : 's'} assigned
                          {unassignedCount > 0 ? ` · ${unassignedCount} will stay with ${employeeName(selected)}` : ''}
                        </p>
                        <button
                          type="button"
                          className="crm-btn-primary h-9 text-xs"
                          disabled={assignedCount === 0 || busy}
                          onClick={() => setConfirming(true)}
                        >
                          <ArrowsLeftRight size={14} />
                          <span>Review handover</span>
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Confirm handover */}
      {confirming && selected && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="handover-confirm-title">
          <div className="crm-modal max-w-md">
            <div className="crm-modal-header">
              <h3 id="handover-confirm-title" className="text-sm font-bold text-slate-900">Confirm handover</h3>
            </div>
            <div className="crm-modal-body space-y-2 text-xs text-slate-700">
              <p>{employeeName(selected)}&apos;s work will move to:</p>
              <ul className="space-y-1">
                {byReceiver.map(([id, n]) => (
                  <li key={id} className="flex justify-between rounded-lg bg-slate-50 px-3 py-1.5">
                    <span className="font-medium">{nameById.get(id) ?? 'Team member'}</span>
                    <span className="tabular-nums">{n} item{n === 1 ? '' : 's'}</span>
                  </li>
                ))}
              </ul>
              {unassignedCount > 0 && (
                <p className="text-amber-700">{unassignedCount} item(s) stay with {employeeName(selected)}.</p>
              )}
              <p className="text-slate-500">
                The new owners see these records right away, including their full history. You can undo this for 24 hours.
              </p>
            </div>
            <div className="crm-modal-footer">
              <button type="button" className="crm-btn-secondary h-8 text-xs" onClick={() => setConfirming(false)} disabled={busy}>
                Cancel
              </button>
              <button type="button" className="crm-btn-primary h-8 text-xs" onClick={runHandover} disabled={busy}>
                {busy ? 'Handing over…' : 'Hand over'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deactivate */}
      {deactivateOpen && selected && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="handover-deactivate-title">
          <div className="crm-modal max-w-md">
            <div className="crm-modal-header">
              <h3 id="handover-deactivate-title" className="text-sm font-bold text-slate-900">
                Deactivate {employeeName(selected)}
              </h3>
            </div>
            <div className="crm-modal-body space-y-2 text-xs text-slate-700">
              <p>They will no longer be able to sign in. Their records and history are kept.</p>
              {unassignedCount > 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-800">
                  <p className="flex items-center gap-1.5 font-semibold">
                    <Warning size={14} /> {unassignedCount} item{unassignedCount === 1 ? ' is' : 's are'} still assigned to them
                  </p>
                  <p className="mt-1">Hand these over first, or confirm that they can stay unassigned for now.</p>
                  <label className="mt-2 flex items-center gap-2">
                    <input type="checkbox" checked={acceptUnassigned} onChange={(e) => setAcceptUnassigned(e.target.checked)} />
                    <span>Deactivate anyway and leave these items unassigned</span>
                  </label>
                </div>
              ) : (
                <p className="flex items-center gap-1.5 text-emerald-700">
                  <CheckCircle size={14} weight="fill" /> All of their open work has been handed over.
                </p>
              )}
            </div>
            <div className="crm-modal-footer">
              <button type="button" className="crm-btn-secondary h-8 text-xs" onClick={() => setDeactivateOpen(false)} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className="crm-btn-danger h-8 text-xs"
                onClick={deactivate}
                disabled={busy || (unassignedCount > 0 && !acceptUnassigned)}
              >
                {busy ? 'Deactivating…' : 'Deactivate account'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

const HistoryTable: React.FC<{
  handovers: EmployeeHandover[];
  loading: boolean;
  nameById: Map<string, string>;
  expandedId: string | null;
  onToggle: (id: string) => void;
  onUndo: (h: EmployeeHandover) => void;
  busy: boolean;
  canUndo: (h: EmployeeHandover) => boolean;
}> = ({ handovers, loading, nameById, expandedId, onToggle, onUndo, busy, canUndo }) => {
  if (loading) return <div className="crm-card p-6 text-xs text-slate-500">Loading handover history…</div>;
  if (handovers.length === 0) {
    return <div className="crm-card crm-empty p-8 text-sm text-slate-500">No handovers yet.</div>;
  }
  return (
    <div className="crm-card overflow-x-auto">
      <table className="crm-table w-full text-xs">
        <thead>
          <tr>
            <th className="text-left">When</th>
            <th className="text-left">From</th>
            <th className="text-left">To</th>
            <th className="text-left">What moved</th>
            <th className="text-left">By</th>
            <th className="text-left">Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {handovers.map((h) => {
            const left = h.status === 'completed' ? timeLeft(h.undo_deadline) : null;
            const expanded = expandedId === h.id;
            return (
              <React.Fragment key={h.id}>
                <tr className="cursor-pointer hover:bg-slate-50" onClick={() => onToggle(h.id)}>
                  <td className="whitespace-nowrap">{formatDateTime(h.created_at)}</td>
                  <td className="font-medium">{h.from_user_name || nameById.get(h.from_user_id) || 'Former employee'}</td>
                  <td>{h.recipient_ids.map((id) => nameById.get(id) ?? 'Team member').join(', ')}</td>
                  <td>{countsText(h.counts)}</td>
                  <td>{h.performed_by_name || nameById.get(h.performed_by) || ''}</td>
                  <td>
                    {h.status === 'undone' ? (
                      <span className="crm-badge crm-badge-neutral">Undone {formatDate(h.undone_at)}</span>
                    ) : (
                      <span className="crm-badge crm-badge-emerald">Completed</span>
                    )}
                  </td>
                  <td className="text-right" onClick={(e) => e.stopPropagation()}>
                    {left && canUndo(h) && (
                      <button type="button" className="crm-btn-secondary h-7 text-[11px]" onClick={() => onUndo(h)} disabled={busy}>
                        <ArrowCounterClockwise size={12} />
                        <span>Undo</span>
                        <span className="flex items-center gap-0.5 text-slate-400">
                          <ClockCountdown size={11} /> {left}
                        </span>
                      </button>
                    )}
                  </td>
                </tr>
                {expanded && (
                  <tr>
                    <td colSpan={7} className="bg-slate-50/60">
                      <p className="mb-1 text-[11px] text-slate-500">{h.reason}</p>
                      <ul className="grid gap-1 sm:grid-cols-2">
                        {h.items.map((i) => (
                          <li key={`${i.kind}:${i.record_id}`} className="flex justify-between gap-2 rounded bg-white px-2 py-1">
                            <span className="truncate">
                              <span className="text-slate-400">{KIND_LABELS[i.kind] ?? i.kind}:</span> {i.label}
                            </span>
                            <span className="shrink-0 text-slate-500">→ {nameById.get(i.to_user_id) ?? 'Team member'}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
