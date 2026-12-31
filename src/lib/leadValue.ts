import type { Lead, LeadStatus } from '@/types/crm';

/**
 * How likely an open lead is to become a client. Simulated earnings count this
 * share of a lead's value; every screen that shows both figures uses this table.
 */
export const LEAD_STATUS_CHANCE: Record<LeadStatus, number> = {
  new: 0.2,
  contacted: 0.35,
  qualified: 0.6,
  converted: 0,
  disqualified: 0,
};

type Valued = Pick<Lead, 'expected_value_npr' | 'estimated_value_npr'>;

/** A lead's full value. The lead editor saves the expected value; older leads only have an estimate. */
export function leadFullValueNpr(lead: Valued): number {
  return Number(lead.expected_value_npr ?? lead.estimated_value_npr ?? 0) || 0;
}

/** The part of a lead's value counted in simulated earnings. */
export function leadSimulatedValueNpr(lead: Valued & Pick<Lead, 'status'>): number {
  return Math.round(leadFullValueNpr(lead) * (LEAD_STATUS_CHANCE[lead.status] ?? 0));
}
