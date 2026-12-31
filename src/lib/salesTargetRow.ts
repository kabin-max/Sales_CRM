import type { SalesTarget } from '@/types/crm';

/**
 * The app calls a month's client goal `clients_target`; the database column is
 * still `sales_targets.deals_won_target` (migration 001).
 */
export function fromSalesTargetRow(row: Record<string, unknown>): SalesTarget {
  const { deals_won_target, ...rest } = row;
  return { ...rest, clients_target: Number(rest.clients_target ?? deals_won_target ?? 0) } as unknown as SalesTarget;
}

export function toSalesTargetRow<T extends { clients_target?: number }>(
  input: T,
): Omit<T, 'clients_target'> & { deals_won_target?: number } {
  const { clients_target, ...rest } = input;
  return clients_target === undefined ? rest : { ...rest, deals_won_target: clients_target };
}
