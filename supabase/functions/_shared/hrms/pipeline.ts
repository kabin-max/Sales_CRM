/**
 * HRMS — recruitment status machine.
 *
 * Every status change goes through `assertTransition`. The same graph is
 * enforced in Postgres by trigger `hr_enforce_pipeline_transition`
 * (migration 027); a unit test keeps the two in step.
 *
 * Statuses change only as the consequence of an authorized ACTION (screen,
 * shortlist, schedule, evaluate, decide, offer…). There is no "set status"
 * endpoint.
 */
import { HrError, type LegacyStage, type PipelineStatus, STATUS_LABELS } from './types.ts';

const HOLDABLE: PipelineStatus[] = [
  'applied',
  'under_screening',
  'shortlisted',
  'interview_scheduled',
  'interview_completed',
  'pending_evaluation',
  'recommended',
  'pending_final_approval',
];

export const TRANSITIONS: Readonly<Record<PipelineStatus, readonly PipelineStatus[]>> = {
  applied: ['under_screening', 'rejected', 'withdrawn', 'on_hold'],
  under_screening: ['shortlisted', 'rejected', 'withdrawn', 'on_hold'],
  shortlisted: ['interview_scheduled', 'rejected', 'withdrawn', 'on_hold'],
  // back to shortlisted when every scheduled interview is cancelled
  interview_scheduled: ['interview_completed', 'shortlisted', 'rejected', 'withdrawn', 'on_hold'],
  // another round scheduled, or all evaluations in
  interview_completed: ['interview_scheduled', 'pending_evaluation', 'rejected', 'withdrawn', 'on_hold'],
  // hiring manager: recommend / request another interview / reject / hold
  pending_evaluation: ['recommended', 'shortlisted', 'interview_scheduled', 'rejected', 'withdrawn', 'on_hold'],
  recommended: ['pending_final_approval', 'rejected', 'withdrawn', 'on_hold'],
  // approver: approve / reject / request further evaluation
  pending_final_approval: ['selected', 'rejected', 'pending_evaluation', 'withdrawn', 'on_hold'],
  selected: ['offer_sent', 'rejected', 'withdrawn'],
  offer_sent: ['offer_accepted', 'offer_declined', 'withdrawn'],
  offer_accepted: ['hired', 'withdrawn'],
  hired: [],
  // reopen (HR administrator)
  rejected: ['under_screening'],
  withdrawn: [],
  // resume returns to the status recorded in on_hold_from
  on_hold: [...HOLDABLE, 'rejected', 'withdrawn'],
  // revise the offer (HR administrator)
  offer_declined: ['selected'],
};

export const HOLDABLE_STATUSES: readonly PipelineStatus[] = HOLDABLE;

/** Statuses after which the candidate is out of the active pipeline. */
export const CLOSED_STATUSES: readonly PipelineStatus[] = ['hired', 'rejected', 'withdrawn', 'offer_declined'];

export function canTransition(from: PipelineStatus, to: PipelineStatus): boolean {
  return (TRANSITIONS[from] ?? []).includes(to);
}

export function assertTransition(from: PipelineStatus, to: PipelineStatus): void {
  if (!canTransition(from, to)) {
    throw new HrError(
      409,
      'INVALID_TRANSITION',
      `A candidate in "${STATUS_LABELS[from]}" cannot move to "${STATUS_LABELS[to]}".`,
      { from, to },
    );
  }
}

export function isActiveStatus(s: PipelineStatus): boolean {
  return !CLOSED_STATUSES.includes(s);
}

/** Mirror kept in the legacy `status` column for Digo-CMS and older screens. */
export function legacyStageFor(s: PipelineStatus): LegacyStage {
  switch (s) {
    case 'applied':
    case 'under_screening':
      return 'New';
    case 'shortlisted':
      return 'Shortlisted';
    case 'interview_scheduled':
    case 'interview_completed':
    case 'pending_evaluation':
    case 'recommended':
    case 'pending_final_approval':
    case 'selected':
    case 'on_hold':
      return 'Interview';
    case 'offer_sent':
    case 'offer_accepted':
    case 'hired':
      return 'Offered';
    case 'rejected':
    case 'withdrawn':
    case 'offer_declined':
      return 'Rejected';
  }
}
