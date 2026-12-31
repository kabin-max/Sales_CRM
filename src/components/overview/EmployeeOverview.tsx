import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowClockwise, ArrowRight, CalendarCheck, CheckCircle, Target, Warning } from '@phosphor-icons/react';
import { useToast } from '../../context/ToastContext';
import { crmStore } from '../../lib/crmStore';
import { getFollowUpDueStatus } from '../../lib/formatters';
import { hrmsAvailable } from '../../lib/hrms/availability';
import { hrApi, type GoalView, type PerformanceReviewView, type PipView } from '../../lib/hrms/api';
import { SelfAssessmentModal, UpdateGoalModal } from '../../pages/hr/workspace/PerformancePages';
import { SalesPerformanceStrip } from '../dashboard/SalesPerformanceStrip';
import { MarketingTasksKpiStrip } from '../marketing/MarketingTasksKpiStrip';

/**
 * The Overview page for a regular employee: a short, plain-language summary of
 * their own work and their performance review. Team Leads and Admins keep the
 * detailed overview.
 */

export interface EmployeeOverviewProps {
  firstName: string;
  departmentName: string;
  departmentHomePath: string;
  isSales: boolean;
  isMarketing?: boolean;
  /** The main piece of work for this department (open leads, tickets, ...). */
  mainWork: { label: string; value: number; subtext: string; to: string };
  leaves: ReadonlyArray<{ status: string; days?: number }>;
  loading: boolean;
  /** Being read again while the last figures stay on screen. */
  refreshing?: boolean;
  onRefresh: () => void;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function greeting(now = new Date()): string {
  const h = now.getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

function niceDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// Sales: follow-ups and this week's activity
// ---------------------------------------------------------------------------

interface SalesWork {
  dueToday: number;
  overdue: number;
  doneThisWeek: number;
  callsThisWeek: number;
  meetingsThisWeek: number;
}

function useSalesWork(enabled: boolean, refreshKey: number): SalesWork | null {
  const [work, setWork] = useState<SalesWork | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    crmStore
      .getActivities()
      .then((activities) => {
        if (cancelled) return;
        const weekAgo = Date.now() - WEEK_MS;
        const inLastWeek = (iso?: string | null) => Boolean(iso) && new Date(iso as string).getTime() >= weekAgo;
        const tasks = activities.filter((a) => a.is_task && !a.is_deleted);
        const logged = activities.filter((a) => !a.is_task && !a.is_deleted && inLastWeek(a.occurred_at));
        setWork({
          dueToday: tasks.filter((t) => getFollowUpDueStatus(t) === 'today').length,
          overdue: tasks.filter((t) => getFollowUpDueStatus(t) === 'overdue').length,
          doneThisWeek: tasks.filter((t) => inLastWeek(t.completed_at)).length,
          callsThisWeek: logged.filter((a) => a.type === 'call').length,
          meetingsThisWeek: logged.filter((a) => a.type === 'meeting').length,
        });
      })
      .catch(() => {
        if (!cancelled) setWork(null);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, refreshKey]);
  return work;
}

// ---------------------------------------------------------------------------
// Performance review and goals
// ---------------------------------------------------------------------------

interface ReviewData {
  goals: GoalView[];
  reviews: PerformanceReviewView[];
  pips: PipView[];
}

function useMyReview(refreshKey: number): { data: ReviewData | null; failed: boolean; reload: () => void } {
  const [data, setData] = useState<ReviewData | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const enabled = hrmsAvailable();

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([
      hrApi.goals({ mine: true }),
      hrApi.performanceReviews({ mine: true }),
      hrApi.pips({ mine: true }),
    ])
      .then(([goals, reviews, pips]) => {
        if (cancelled) return;
        setData({ goals, reviews, pips });
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, refreshKey, tick]);

  return { data, failed, reload: useCallback(() => setTick((t) => t + 1), []) };
}

/** One sentence that says where the review stands, in everyday words. */
function reviewStatusText(r: PerformanceReviewView): string {
  switch (r.status) {
    case 'pending_self':
      return `Please write your self-review for ${r.cycle_name} by ${niceDate(r.due_date)}.`;
    case 'pending_manager':
      return `Thanks for your self-review. Your manager is reviewing it now.`;
    case 'pending_hr':
    case 'pending_approval':
      return `Your manager has reviewed it. HR is finishing it up.`;
    case 'completed':
      return r.final_rating !== null && r.final_rating !== undefined
        ? `Completed. Your final rating is ${r.final_rating} out of 5.`
        : 'Completed.';
    default:
      return 'In progress.';
  }
}

function latestReview(reviews: PerformanceReviewView[]): PerformanceReviewView | null {
  if (reviews.length === 0) return null;
  // An open review needing the employee comes first, then the most recent one.
  const waiting = reviews.find((r) => r.status === 'pending_self');
  if (waiting) return waiting;
  return [...reviews].sort((a, b) => (b.due_date || b.created_at).localeCompare(a.due_date || a.created_at))[0];
}

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

const SummaryCard: React.FC<{
  title: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  to?: string;
  linkText?: string;
}> = ({ title, value, note, to, linkText }) => (
  <div className="crm-card p-4 flex flex-col">
    <span className="text-xs font-medium text-slate-500">{title}</span>
    <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">{value}</div>
    {(note || to) && (
      <div className="mt-auto pt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        {note && <div className="text-slate-500">{note}</div>}
        {to && (
          <Link to={to} className="ml-auto inline-flex items-center gap-1 font-semibold text-blue-600 hover:underline">
            {linkText || 'Open'} <ArrowRight aria-hidden="true" size={12} weight="bold" />
          </Link>
        )}
      </div>
    )}
  </div>
);

const ProgressBar: React.FC<{ pct: number; tone: 'blue' | 'emerald' | 'rose' }> = ({ pct, tone }) => {
  const color = tone === 'emerald' ? 'bg-emerald-500' : tone === 'rose' ? 'bg-rose-500' : 'bg-blue-500';
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <div className="h-1.5 w-full rounded-full bg-slate-100" role="progressbar" aria-valuenow={clamped} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-1.5 rounded-full ${color}`} style={{ width: `${clamped}%` }} />
    </div>
  );
};

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export const EmployeeOverview: React.FC<EmployeeOverviewProps> = ({
  firstName,
  departmentName,
  departmentHomePath,
  isSales,
  isMarketing = false,
  mainWork,
  leaves,
  loading,
  refreshing = loading,
  onRefresh,
}) => {
  const { showToast } = useToast();
  const [refreshKey, setRefreshKey] = useState(0);
  const sales = useSalesWork(isSales, refreshKey);
  const review = useMyReview(refreshKey);
  const [goalToUpdate, setGoalToUpdate] = useState<GoalView | null>(null);
  const [reviewToWrite, setReviewToWrite] = useState<PerformanceReviewView | null>(null);

  const pendingLeave = leaves.filter((l) => l.status === 'pending').length;
  const approvedDays = leaves
    .filter((l) => l.status === 'approved')
    .reduce((sum, l) => sum + (Number(l.days) || 0), 0);

  const current = review.data ? latestReview(review.data.reviews) : null;
  const goals = (review.data?.goals ?? []).filter((g) => g.status !== 'cancelled').slice(0, 5);
  const activePlan = (review.data?.pips ?? []).find((p) => p.status === 'active' || p.status === 'extended');

  const refresh = () => {
    setRefreshKey((k) => k + 1);
    onRefresh();
  };

  return (
    <div className="crm-page" data-testid="employee-overview">
      {/* Greeting */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            {greeting()}, {firstName}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Here is a quick look at your work and your review in {departmentName}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={refresh} disabled={refreshing} className="crm-btn-secondary h-8" title="Refresh">
            <ArrowClockwise aria-hidden="true" weight="bold" size={13} className={refreshing ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
          <Link to={departmentHomePath} className="crm-btn-primary h-8">
            <span>Go to my work</span>
            <ArrowRight aria-hidden="true" weight="bold" size={12} />
          </Link>
        </div>
      </div>

      {/* My work */}
      <section aria-labelledby="my-work-heading" className="space-y-3">
        <h3 id="my-work-heading" className="crm-section-title">My work</h3>
        <div className={`grid grid-cols-1 sm:grid-cols-2 ${isSales ? 'lg:grid-cols-3' : ''} gap-3.5`}>
          <SummaryCard
            title={mainWork.label}
            value={loading ? '…' : mainWork.value}
            note={mainWork.subtext}
            to={mainWork.to}
            linkText="View"
          />
          {isSales && (
            <SummaryCard
              title="Follow-ups due today"
              value={sales ? sales.dueToday : '…'}
              note={
                sales && sales.overdue > 0 ? (
                  <span className="inline-flex items-center gap-1 font-medium text-rose-600">
                    <Warning aria-hidden="true" size={12} weight="fill" /> {plural(sales.overdue, 'follow-up')} overdue
                  </span>
                ) : (
                  'Nothing overdue'
                )
              }
              to="/follow-ups"
              linkText="Open follow-ups"
            />
          )}
          <SummaryCard
            title="My leave"
            value={pendingLeave > 0 ? plural(pendingLeave, 'request') : 'All clear'}
            note={
              pendingLeave > 0
                ? 'Waiting for approval'
                : approvedDays > 0
                  ? `${plural(approvedDays, 'day')} of leave approved so far`
                  : 'No leave requests waiting'
            }
            to="/me/leave"
            linkText="Apply for leave"
          />
        </div>

        {isSales && <SalesPerformanceStrip />}
        {isMarketing && <MarketingTasksKpiStrip />}

        {isSales && sales && (
          <p className="crm-card px-4 py-3 text-xs text-slate-600 flex items-center gap-2">
            <CheckCircle aria-hidden="true" size={16} weight="fill" className="text-emerald-500 shrink-0" />
            <span>
              In the last 7 days you finished {plural(sales.doneThisWeek, 'follow-up')}, logged{' '}
              {plural(sales.callsThisWeek, 'call')} and {plural(sales.meetingsThisWeek, 'meeting')}.
            </span>
          </p>
        )}
      </section>

      {/* My review */}
      {hrmsAvailable() && (
        <section aria-labelledby="my-review-heading" className="space-y-3">
          <h3 id="my-review-heading" className="crm-section-title">My review</h3>

          {review.failed ? (
            <div className="crm-card p-4 text-xs text-slate-500 flex items-center justify-between gap-3">
              <span>Your review details could not be loaded right now.</span>
              <button type="button" onClick={review.reload} className="crm-btn-secondary h-7 text-xs">
                Try again
              </button>
            </div>
          ) : !review.data ? (
            <div className="h-24 crm-skeleton" />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {/* Review status */}
              <div className="crm-card p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                  <CalendarCheck aria-hidden="true" size={15} /> Performance review
                </div>
                {current ? (
                  <>
                    <div className="text-sm font-semibold text-slate-900">{current.cycle_name}</div>
                    <p className="text-xs text-slate-600">{reviewStatusText(current)}</p>
                    {current.status === 'completed' && current.manager_feedback && (
                      <p className="rounded-md bg-slate-50 p-2.5 text-xs text-slate-600">
                        <span className="font-medium text-slate-700">Manager’s note: </span>
                        {current.manager_feedback}
                      </p>
                    )}
                    {current.status === 'pending_self' && (
                      <button type="button" onClick={() => setReviewToWrite(current)} className="crm-btn-primary h-8">
                        Write my self-review
                      </button>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-slate-500">No review is open for you right now.</p>
                )}
              </div>

              {/* Goals */}
              <div className="crm-card p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                  <Target aria-hidden="true" size={15} /> My goals
                </div>
                {goals.length === 0 ? (
                  <p className="text-xs text-slate-500">You have no goals set yet.</p>
                ) : (
                  <ul className="space-y-3">
                    {goals.map((g) => {
                      const done = g.status === 'completed';
                      const atRisk = g.status === 'at_risk';
                      return (
                        <li key={g.id} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-800 truncate">{g.title}</span>
                            {g.scope === 'individual' && !done && (
                              <button
                                type="button"
                                onClick={() => setGoalToUpdate(g)}
                                className="text-[11px] font-semibold text-blue-600 hover:underline shrink-0"
                              >
                                Update
                              </button>
                            )}
                          </div>
                          <ProgressBar pct={g.progress_pct} tone={done ? 'emerald' : atRisk ? 'rose' : 'blue'} />
                          <div className="text-[11px] text-slate-500">
                            {done ? 'Done' : `${Math.round(g.progress_pct)}% done`}
                            {!done && g.due_date ? ` · due ${niceDate(g.due_date)}` : ''}
                            {atRisk && <span className="ml-1 font-medium text-rose-600">· needs attention</span>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {activePlan && (
                <div className="crm-card p-4 lg:col-span-2 border-amber-200 bg-amber-50/40 text-xs text-slate-700">
                  <div className="font-semibold text-slate-900">Improvement plan until {niceDate(activePlan.end_date)}</div>
                  <p className="mt-1">{activePlan.gaps}</p>
                  <p className="mt-1 text-slate-500">Your manager will check in with you on how it is going.</p>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {goalToUpdate && (
        <UpdateGoalModal
          goal={goalToUpdate}
          onClose={() => setGoalToUpdate(null)}
          onSaved={() => {
            setGoalToUpdate(null);
            showToast('Goal progress saved', 'success');
            review.reload();
          }}
        />
      )}
      {reviewToWrite && (
        <SelfAssessmentModal
          review={reviewToWrite}
          onClose={() => setReviewToWrite(null)}
          onSaved={() => {
            setReviewToWrite(null);
            showToast('Self-review sent to your manager', 'success');
            review.reload();
          }}
        />
      )}
    </div>
  );
};

export default EmployeeOverview;
